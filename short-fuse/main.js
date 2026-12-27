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
    const settings = { sens: 1, sound: true, haptics: true, autoFire: true, seenHints: 0 };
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
        inacc: [0.1, 0.07, 4.6, 12], recoilUp: 1.04, recoilSide: 0.64, settle: 8, recover: 7.5, kick: 1.12, zoom: 0 },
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
      box("sandstone", -25, 0, -24, -8, 2.94, -9, { surf: "stone", col: SAND });
      box("tile", -25, 2.94, -24, -8, 3, -9, { surf: "tile", showTop: true });                       // the roof terrace is laid in fired tile
      stairs("sandstone", 12, 0.25, (i) => [-19, -3 - (i + 1) * 0.5, -13, -3 - i * 0.5]);
      stairs("sandstone", 12, 0.25, (i) => [-15 - (i + 1) * 0.5, -25.4, -15 - i * 0.5, -24]);
      box("sandstone", -23, 0, -25.4, -21, 2.94, -24, { surf: "stone", col: SAND }); box("tile", -23, 2.94, -25.4, -21, 3, -24, { surf: "tile", showTop: true });
      box("sandstone", -8, 0, -22.6, -6.4, 2.94, -21, { surf: "stone", col: SAND }); box("tile", -8, 2.94, -22.6, -6.4, 3, -21, { surf: "tile", showTop: true });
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
      prop("cart", 16.5, 0, 22.8, 0.5, {}); prop("palm", -15.8, 0, 23.6, 0, { h: 7.8, seed: 2 }); prop("palm", 21.4, 0, 23.4, 0, { h: 9.4, seed: 5 }); prop("palm", -14.2, 0, 24.6, 0, { h: 5.6, seed: 8 });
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
      // Each is a block with a parapet, windows and shutters on every side, and a roof somebody uses.
      const hsh = (n) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
      let farN = 0;
      const far = (x0, z0, x1, z1, h, col) => {
        const O = { collide: false, lm: false, clip: false, cut: false }, id = ++farN;
        box("plaster", x0, 0, z0, x1, h, z1, Object.assign({ col, faces: 0b110011, far: true }, O));
        box("plaster", x0 - 0.14, h - 0.34, z0 - 0.14, x1 + 0.14, h - 0.04, z1 + 0.14, Object.assign({ col: [col[0] * 0.86, col[1] * 0.84, col[2] * 0.8] }, O));
        box("plaster", x0 + 0.5, h - 0.04, z0 + 0.5, x1 - 0.5, h + 0.02, z1 - 0.5, Object.assign({ col: [col[0] * 0.8, col[1] * 0.78, col[2] * 0.74] }, O));
        let k = 0;
        for (const [ax, c0, c1, plane, out] of [["x", x0, x1, z0, -1], ["x", x0, x1, z1, 1], ["z", z0, z1, x0, -1], ["z", z0, z1, x1, 1]]) {
          const n = Math.max(1, Math.floor((c1 - c0) / 3.4));
          for (let row = 0; row < 2; row++) for (let i = 0; i < n; i++) {
            const rr2 = hsh(id * 31 + (k++) * 7.3); if (rr2 < 0.28) continue;
            const c = c0 + (i + 0.5) * (c1 - c0) / n + (hsh(id + k) - 0.5) * 0.6, y = (row ? h * 0.66 : h * 0.34) + (hsh(id * 3 + k) - 0.5) * 0.5, w2 = 0.36 + hsh(k + id) * 0.14, hh = 0.55 + hsh(k * 3 + id) * 0.2, p0 = plane + out * 0.01, p1 = plane + out * 0.07;
            const shut = rr2 > 0.72, m2 = shut ? "wood" : "dark", cc = shut ? (hsh(k) > 0.5 ? [0.5, 0.8, 0.75] : [1.1, 0.75, 0.5]) : undefined;
            if (ax === "x") box(m2, c - w2, y - hh, Math.min(p0, p1), c + w2, y + hh, Math.max(p0, p1), Object.assign({ col: cc }, O));
            else box(m2, Math.min(p0, p1), y - hh, c - w2, Math.max(p0, p1), y + hh, c + w2, Object.assign({ col: cc }, O));
          }
        }
        prop("roofkit", (x0 + x1) / 2, h, (z0 + z1) / 2, 0, { hx: (x1 - x0) / 2 - 0.9, hz: (z1 - z0) / 2 - 0.9, seed: id * 13 + 5, far: true });
      };
      far(27.5, -30, 36, -12, 11.5, PALE); far(28, -10, 40, 6, 9.6, OCHRE); far(27.5, 8, 34, 24, 12.2, CREAM); far(30, -44, 44, -32, 14, ROSE);
      far(-8, -42, 10, -30.5, 10.4, CREAM); far(12, -40, 26, -30.5, 12.6, PALE); far(-30, -46, -12, -34, 11.8, OCHRE); far(-40, -30, -28, -12, 12.8, PALE);
      far(-38, -10, -27.5, 8, 10.6, ROSE); far(-36, 10, -27.5, 28, 13, CREAM); far(-24, 29.5, -6, 40, 9.2, OCHRE); far(8, 29.5, 30, 42, 10.2, PALE); far(-4, 34, 6, 46, 13.5, ROSE);
      for (const [x, y, z, hx, hz, seed] of [[21.5, 7, 28.5, 5, 1.6, 91], [9, 6.4, 5, 4, 3, 92], [-22.5, 7, 6, 2.4, 5, 93], [27, 7, -4, 1.2, 6, 94]]) prop("roofkit", x, y, z, 0, { hx, hz, seed, far: true });
      prop("tower", 31, 0, -37, 0, { h: 24 }); prop("dome", -33, 12.8, -21, 0, { r: 2.6 }); prop("dome", 36, 14, -38, 0, { r: 3.0 });
      for (const [x, z, h, seed] of [[30, 16, 15, 11], [-30, -2, 14.5, 12], [20, -33, 16, 13], [-14, -36, 15, 14], [-10, 32, 13.5, 15], [33, -4, 15.5, 16], [26.8, 27, 14, 17], [-27.2, -27, 16.5, 18]]) prop("palm", x, 0, z, 0, { h, seed, far: true });

      // ---- the vats ----
      const VATS = [];
      for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) VATS.push([-1.5 + i * 3.6, -9.6 - k * 3.4, 1.35, [0, 1, 2, 1, 3, 0, 2, 0, 1][i * 3 + k]]);
      // Years of dye have gone into the stone: deep inside each vat, over its lip, and in runs down the outside.
      const DYE_RGB = [[0.09, 0.17, 0.5], [0.86, 0.56, 0.1], [0.58, 0.13, 0.08], [0.88, 0.84, 0.74]];
      const tintOf = (d, k) => { const c = DYE_RGB[d], m = Math.max(c[0], c[1], c[2]); return [1 + (c[0] / m * 1.12 - 1) * k, 1 + (c[1] / m * 1.12 - 1) * k, 1 + (c[2] / m * 1.12 - 1) * k]; };
      const stains = [];
      for (const [vx, vz, vr, dye] of VATS) {
        tube("limestone", vx, vz, vr + 0.3, 0, 0.3, { seg: 32, col: tintOf(dye, 0.3) });
        ring("limestone", vx, vz, vr, vr + 0.3, 0.3, { seg: 32, col: tintOf(dye, 0.55) });
        tube("limestone", vx, vz, vr, 0.02, 0.3, { seg: 32, inside: true, col: tintOf(dye, 0.9) });
        // Splashes and puddles round each one, and drips where cloth was carried away.
        for (let i = 0; i < 6; i++) { const a = hsh(vx * 3.1 + vz * 1.7 + i * 9.7) * TAU, d = vr + 0.35 + hsh(vx + vz * 2.3 + i * 5.1) * 1.1; stains.push({ x: vx + Math.cos(a) * d, z: vz + Math.sin(a) * d, r: 0.3 + hsh(i * 3.3 + vx - vz) * 0.75, dye, rot: a * 3 }); }
        colliders.push({ t: 1, x: vx, z: vz, r0: vr, r1: vr + 0.3, y0: 0, y1: 0.3, surf: SURF.stone, stand: true });
        colliders.push({ t: 2, x: vx, z: vz, r: vr, y: -0.15, surf: SURF.water });
        prop("dye", vx, 0.12, vz, 0, { r: vr, dye });
      }

      // A trail of drips from the vats to the drying racks and the pigment store, and under the cloth lines of Long.
      for (let i = 0; i < 16; i++) stains.push({ x: -2 + hsh(i * 7.7) * 13, z: -24.5 + hsh(i * 3.9 + 2) * 7.5, r: 0.18 + hsh(i * 1.3) * 0.5, dye: (i * 7) % 3, rot: i });
      for (let i = 0; i < 14; i++) stains.push({ x: 18.6 + hsh(i * 5.3 + 1) * 5.8, z: -16 + hsh(i * 2.9 + 4) * 29, r: 0.16 + hsh(i * 4.1) * 0.42, dye: (i * 5) % 3, rot: i * 2 });
      // The working floor in front of the pigment store is marked out in old yellow paint: this is where the charge goes.
      {
        const S = { x0: -1, z0: -26.5, x1: 13, z1: -18.5 }, L = 1.7, W = 0.15, Y = 0.012, O = { col: [1.45, 1.05, 0.4], collide: false, lm: false, clip: false, cut: false };
        for (const [cx, cz, sx, sz] of [[S.x0, S.z0, 1, 1], [S.x1, S.z0, -1, 1], [S.x0, S.z1, 1, -1], [S.x1, S.z1, -1, -1]]) {
          box("plaster", Math.min(cx, cx + sx * L), 0, Math.min(cz, cz + sz * W), Math.max(cx, cx + sx * L), Y, Math.max(cz, cz + sz * W), O);
          box("plaster", Math.min(cx, cx + sx * W), 0, Math.min(cz, cz + sz * L), Math.max(cx, cx + sx * W), Y, Math.max(cz, cz + sz * L), O);
        }
        for (let x = S.x0 + 3.1; x < S.x1 - 2.6; x += 2.5) box("plaster", x, 0, S.z1 - W, x + 1.2, Y, S.z1, O);
        for (let z = S.z0 + 2.4; z < S.z1 - 2; z += 2.5) { box("plaster", S.x0, 0, z, S.x0 + W, Y, z + 1.2, O); box("plaster", S.x1 - W, 0, z, S.x1, Y, z + 1.2, O); }
      }

      // Light, in the units both the baker and the shaders use: sun irradiance at normal incidence
      // and sky radiance. skyRadiance() here and the sky shader are the same formula.
      const LIGHT = {
        sun: [0.409, 0.669, 0.617], sunE: [3.2, 2.98, 2.6], zenith: [0.115, 0.18, 0.32], horizon: [0.37, 0.42, 0.49], glow: [0.5, 0.42, 0.3], ground: [0.27, 0.23, 0.18],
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
        colliders, props, decals, stains, DYE_RGB, SURF, LIGHT, skyRadiance, ALBEDO,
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
    const BAKE = { hash: "83a88d17951c549e", lm: { size: 512, scale: 2, lum: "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", chroma: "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" }, probes: { scale: 2.5, data: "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" } };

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
    const GLX = { hdr: !(TEST && TEST.ldr) && (renderer.extensions.has("EXT_color_buffer_float") || renderer.extensions.has("EXT_color_buffer_half_float")), aniso: renderer.capabilities.getMaxAnisotropy() };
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
      uFogColor: { value: V3(1.45, 1.5, 1.5) }, uFogDensity: { value: 0.0042 },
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
  float crack = smoothstep(0.012, 0.0, v.y - v.x) * smoothstep(0.6, 0.7, fbm(uv + 3.7, 4.0, 2));       // hairlines, and only here and there
  float chip = smoothstep(0.69, 0.73, fbm(uv + 9.1, 3.0, 5));
  float h = 0.5 + (big - 0.5) * 0.4 + (tr - 0.5) * 0.18 + (grain - 0.5) * 0.08 - crack * 0.09 - chip * 0.1;
  alb = vec3(0.80, 0.77, 0.70) * (0.92 + 0.13 * big + 0.06 * (tr - 0.5) + 0.04 * (grain - 0.5));
  alb = mix(alb, vec3(0.7, 0.64, 0.54) * (0.9 + 0.2 * grain), chip * 0.5);
  alb *= 1.0 - crack * 0.22;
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
  float n1 = fbm(uv + rnd * 5.0, 6.0, 5), pits = smoothstep(0.8, 0.9, vn(uv * 64.0 + rnd * 9.0, 64.0) * 0.7 + vn(uv * 128.0 + 3.0, 128.0) * 0.3);
  float strata = fbm(uv * vec2(1.0, 4.0) + rnd, 4.0, 3);
  float h = bevel * 0.55 + (n1 - 0.5) * 0.28 - pits * 0.14 - mortar * 0.25 + rnd * 0.07 + (strata - 0.5) * 0.1;
  vec3 stone = mix(vec3(0.63, 0.52, 0.37), vec3(0.73, 0.63, 0.47), rnd) * (0.86 + 0.28 * n1);
  stone = mix(stone, stone * vec3(0.92, 0.84, 0.72), smoothstep(0.45, 0.8, strata) * 0.5);
  alb = mix(stone, vec3(0.56, 0.5, 0.41), mortar) * (1.0 - pits * 0.16);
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
  // A palm frond: a pale rib, and leaflets slanting away from it that part more and more towards their tips.
  float x = abs(uv.x - 0.5) * 2.0;
  float taper = smoothstep(0.0, 0.08, uv.y) * (1.0 - smoothstep(0.55, 1.0, uv.y) * 0.85);
  float lf = abs(fract(uv.y * 30.0 + x * 5.5) - 0.5) * 2.0;
  float gap = mix(0.82, 0.3, smoothstep(0.1, 1.0, x / max(taper, 0.05)));
  float a = step(x, taper) * smoothstep(gap + 0.08, gap, lf);
  a = max(a, step(x, 0.05) * step(uv.y, 0.98));
  vec3 young = vec3(0.4, 0.52, 0.1), old = vec3(0.12, 0.26, 0.05);
  alb = mix(young, old, smoothstep(0.1, 0.9, x) * 0.7 + lf * 0.3) * (0.85 + 0.3 * vn(uv * 32.0, 32.0));
  alb = mix(alb, vec3(0.5, 0.4, 0.16), smoothstep(0.75, 1.0, x / max(taper, 0.05)) * 0.35);
  alb = mix(alb, vec3(0.52, 0.5, 0.26), step(x, 0.05) * 0.85);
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
  return mix(c, uFogColor + uGlow * s * 0.9, f);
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
// Sunlight past solid things only (walls, roofs): for what is itself thin and moving.
float staticSunSolid(vec3 p, vec3 n) {
  vec4 l = uSunMat * vec4(p + n * 0.05, 1.0);
  vec2 uv = l.xy; float z = l.z - 0.0012;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 1.0;
  vec2 f = fract(uv / uDepthTexel - 0.5), b = uv - f * uDepthTexel;
  float a0 = step(z, unpackDepth(texture2D(uDepthMap, b))), a1 = step(z, unpackDepth(texture2D(uDepthMap, b + vec2(uDepthTexel, 0.0))));
  float a2 = step(z, unpackDepth(texture2D(uDepthMap, b + vec2(0.0, uDepthTexel)))), a3 = step(z, unpackDepth(texture2D(uDepthMap, b + uDepthTexel)));
  return mix(mix(a0, a1, f.x), mix(a2, a3, f.x), f.y);
}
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
    const DADO_COLORS = [COL(0x2f5f9e), COL(0x2b7a72), COL(0xa8482e), COL(0xb08a32)];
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
  vec3 albedo = al.rgb * vCol; float rough = al.a;
  // Up close, the same surface again at a finer scale: grain to look at when your nose is on the wall.
  float dk = smoothstep(6.5, 1.2, length(vWorld - cameraPosition));
  if (dk > 0.0) {
    vec2 uvd = uv * 5.3 + vec2(0.37, 0.11); vec4 a2 = texture2D(uAlbedo, uvd), n2 = texture2D(uNormal, uvd); vec3 avg = texture2D(uAlbedo, uv, 9.0).rgb;
    albedo *= mix(1.0, clamp(dot(a2.rgb, vec3(0.333)) / max(dot(avg, vec3(0.333)), 0.05), 0.6, 1.4), dk * 0.5);
    nt.xy += (n2.xy * 2.0 - 1.0) * uBump * 0.55 * dk;
  }
  vec3 Np = normalize(T * nt.x + B * nt.y + N * nt.z);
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
      if (o.map) defines.SF_MAP = 1; if (o.vm) defines.SF_VM = 1; if (o.vcol) defines.SF_VCOL = 1; if (o.wind) defines.SF_WIND = 1; if (o.alphaTest) defines.SF_ATEST = 1; if (o.thin) defines.SF_THIN = 1; if (o.vmat) defines.SF_VMAT = 1; if (o.fill) defines.SF_FILL = 1;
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
    N = normalize(N + (vec3(fx, fy, fz) - f0) * 1.1);
    float wv = sin(dot(vObj, vec3(2600.0, 900.0, 1700.0))) * sin(dot(vObj, vec3(-900.0, 2600.0, 1500.0))) * clamp(1.0 - length(fwidth(vObj)) * 1100.0, 0.0, 1.0);
    base.rgb *= (0.92 + 0.1 * f0) * (0.95 + 0.07 * wv) * (0.95 + 0.07 * n3);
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
  vec3 sun3 = vec3(staticSunSolid(vWorld, N * sign(dot(N, uSunDir))));
#else
  vec3 sun3 = ndl > 0.0 ? staticSun(vWorld, N) : vec3(0.0);
#endif
  float sun = max(sun3.r, max(sun3.g, sun3.b));
  vec3 ind = probeLight(vWorld, N) * uLit;
#ifdef SF_VM
  // What is in your own hands is never lost in shadow: a soft fill, a little more from above.
  ind = max(ind, vec3(0.2, 0.205, 0.22)) + vec3(0.07) * (0.5 + 0.5 * N.y);
#endif
#ifdef SF_FILL
  // People keep their shape in the shade: a floor under the ambient light and a cool rim against the sky.
  ind = max(ind, vec3(0.14, 0.145, 0.16));
#endif
  vec3 diff = base.rgb * (1.0 - metal);
  // The muzzle flash is a small, short light of its own.
  vec3 fl = uFlashPos.xyz - vWorld; float fd = dot(fl, fl);
  vec3 flash = uFlashCol * uFlashPos.w * max(dot(N, fl * inversesqrt(max(fd, 1e-4))), 0.0) / (1.0 + fd * 2.5);
  vec3 c = diff * (uSunE * ndl * sun3 + ind + flash);
#ifdef SF_THIN
  // Sun from behind comes through thin cloth and leaves, in their own colour.
  c += diff * (base.rgb * 0.6 + 0.4 * diff) * uSunE * max(dot(-N, uSunDir), 0.0) * sun3 * 1.25;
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
#ifdef SF_FILL
  c += (diff + 0.02) * vec3(0.55, 0.62, 0.75) * pow(1.0 - max(dot(N, V), 0.0), 3.0) * (0.25 + 0.75 * clamp(N.y + 0.6, 0.0, 1.0)) * 0.9;
#endif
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

    // Dye standing in a vat: a deep body colour, slow ripples that bend what it reflects (sky overhead,
    // sunlit walls lower down), a hard glint of sun, scum drifted to one side, a dark wet line at the stone,
    // and the rim's shadow worked out from the circle that casts it, so its edge is clean.
    function dyeMaterial(rgb, vat) {
      return new THREE.ShaderMaterial({
        defines: DEFINES(), uniforms: Object.assign({ uDye: { value: V3(rgb[0], rgb[1], rgb[2]) }, uVat: { value: new THREE.Vector4(vat[0], vat[1], vat[2], vat[3]) } }, U),
        vertexShader: "varying vec3 vWorld; varying vec2 vUv; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
        fragmentShader: GLSL_OUT + GLSL_LIGHT + GLSL_PROBE + `
uniform vec3 uDye; uniform vec4 uVat; varying vec3 vWorld; varying vec2 vUv;
float hh(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float nn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hh(i), hh(i + vec2(1.0, 0.0)), f.x), mix(hh(i + vec2(0.0, 1.0)), hh(i + vec2(1.0, 1.0)), f.x), f.y); }
float wave(vec2 p){ return nn(p * 1.9 + vec2(uTime * 0.2, uTime * 0.13)) * 0.62 + nn(p * 4.3 - vec2(uTime * 0.26, uTime * 0.1)) * 0.38; }
void main(){
  vec2 p = vWorld.xz; float e = 0.09;
  float h0 = wave(p), hx = wave(p + vec2(e, 0.0)), hz = wave(p + vec2(0.0, e));
  vec3 N = normalize(vec3((h0 - hx) * 0.8, 1.0, (h0 - hz) * 0.8));
  vec3 V = normalize(cameraPosition - vWorld);
  float r = length(vUv - 0.5) * 2.0;
  vec2 q = p + uSunDir.xz / uSunDir.y * uVat.w - uVat.xy;
  float rim = smoothstep(uVat.z + 0.015, uVat.z - 0.035, length(q));
  vec3 sun3 = staticSun(vWorld + vec3(0.0, uVat.w + 0.08, 0.0), vec3(0.0, 1.0, 0.0)) * rim;
  vec3 ind = probeLight(vWorld, vec3(0.0, 1.0, 0.0));
  float drift = dot(normalize(vUv - 0.5 + 1e-4), vec2(0.74, 0.5));
  float sn = nn(p * 4.0 + uTime * 0.03) * 0.6 + nn(p * 11.0 - uTime * 0.02) * 0.4;
  float scum = smoothstep(0.52, 0.78, sn * 0.75 + r * 0.45 + drift * 0.3 - 0.36) * smoothstep(1.0, 0.9, r);
  float wet = smoothstep(0.9, 0.985, r);
  vec3 body = uDye * (0.72 + 0.28 * h0);
  body = mix(body, uDye * 0.4 + vec3(0.46, 0.44, 0.4), scum * 0.75) * (1.0 - wet * 0.5);
  vec3 c = body * (uSunE * max(uSunDir.y, 0.0) * sun3 * 0.8 + ind * 1.15);
  float fres = 0.05 + 0.95 * pow(1.0 - max(dot(V, N), 0.0), 4.0);
  vec3 R = reflect(-V, N); R.y = abs(R.y);
  vec3 sky = mix(vec3(0.78, 0.82, 0.8), vec3(0.08, 0.26, 0.7), smoothstep(0.0, 0.8, R.y)) * 2.4;
  vec3 walls = vec3(1.0, 0.95, 0.84) * (0.35 + 1.5 * dot(ind, vec3(0.333)));
  c = mix(c, mix(walls, sky, smoothstep(0.03, 0.32, R.y)), fres * (1.0 - scum * 0.85));
  float nh = max(dot(N, normalize(V + uSunDir)), 0.0);
  c += uSunE * sun3 * (pow(nh, 500.0) * 6.0 + pow(nh, 40.0) * 0.2) * (1.0 - scum);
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
        const m = new THREE.Mesh(new THREE.CircleGeometry(p.r, 36), dyeMaterial(p.dye === 4 ? WATER : [DYES[p.dye][0] * 0.7, DYES[p.dye][1] * 0.7, DYES[p.dye][2] * 0.7], [p.x, p.z, p.r, p.dye === 4 ? 0.6 : 0.18]));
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
  float up = max(d.y, 0.0), s = max(dot(d, uSunDir), 0.0);
  // What the eye sees at noon over a hot town: deep blue overhead, paling fast to a warm white band of dust.
  vec3 zen = vec3(0.05, 0.17, 0.55), mid = vec3(0.16, 0.35, 0.76), hor = vec3(0.78, 0.81, 0.8);
  vec3 c = mix(hor, mid, smoothstep(0.0, 0.26, up)); c = mix(c, zen, smoothstep(0.12, 0.9, up));
  c *= 2.35;
  // The sun: a disc, its glare, and a wide warm bloom in the dust around it.
  c += vec3(1.0, 0.9, 0.7) * (pow(s, 5.0) * 0.5 + pow(s, 30.0) * 1.1 + pow(s, 400.0) * 5.0);
  c += vec3(1.0, 0.95, 0.85) * smoothstep(0.99955, 0.9998, s) * 60.0;
  // High cirrus: a thin torn layer, combed by the wind but never in parallel lines.
  if (d.y > 0.04) {
    vec2 q = d.xz / (d.y + 0.18) * 0.8;
    q += (vec2(n2(q * 0.4 + 1.7), n2(q * 0.4 - 4.2)) - 0.5) * 2.4;
    float a1 = n2(q * vec2(0.8, 1.5) + vec2(uTime * 0.004, 0.0)), a2 = n2(q * vec2(2.3, 3.6) + 7.3), a3 = n2(q * 6.5 - 2.0);
    float wisp = smoothstep(0.5, 0.82, a1 * 0.62 + a2 * 0.3 + a3 * 0.08) * smoothstep(0.04, 0.24, d.y) * smoothstep(0.25, 0.6, n2(q * 0.18 + 5.0));
    c = mix(c, vec3(2.6, 2.56, 2.48) * (0.9 + 0.3 * pow(s, 3.0)), wisp * 0.36);
  }
  if (d.y < 0.0) c = mix(hor * 2.35, vec3(1.3, 1.16, 0.92), min(1.0, -d.y * 5.0));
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
        const on = G.started && (e.alive || e.dieT < 3.2);
        if (!on) { b.w = 0; continue; }
        if (!e.alive && chars[i] && chars[i].mesh.visible) {
          // A body on the ground still has a shadow under it: from the hips to the head, where they lie.
          const p = chars[i].bones[BONE.pelvis].matrixWorld.elements, h = chars[i].bones[BONE.head].matrixWorld.elements;
          a.set(p[12], p[13], p[14], clamp01((3.2 - e.dieT) / 0.7)); b.set(h[12], h[13] + 0.12, h[14], 0.24);
          continue;
        }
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
          paint.at(p.x, p.y, p.z).color(0.74, 0.68, 0.56).lathe([[p.r * 1.04, -1.2], [p.r * 1.04, 0], [p.r * 0.98, 0.08]], 18);
          paint.color(0.8, 0.76, 0.66).lathe(Array.from({ length: 9 }, (_, i) => [Math.cos(i / 8 * PI / 2) * p.r * 0.96, 0.08 + Math.sin(i / 8 * PI / 2) * p.r * 0.86]), 18);
          paint.color(0.55, 0.45, 0.2).lathe([[0.12, p.r * 0.86], [0.2, p.r * 0.86 + 0.25], [0.06, p.r * 0.86 + 0.5], [0.14, p.r * 0.86 + 0.7], [0.0, p.r * 0.86 + 1.1]], 8);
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
          // A date palm: a trunk that swells at the foot and is ringed with old leaf scars, a boss of cut
          // bases under the crown, young fronds rising, older ones arching out and down, a few dead ones hanging.
          const lean = (r() - 0.5) * 0.75, dir = r() * TAU, pts = [], rad = [], N = 24;
          for (let i = 0; i <= N; i++) {
            const t = i / N, off = lean * t * t;
            pts.push([p.x + Math.cos(dir) * off, p.y + p.h * t, p.z + Math.sin(dir) * off]);
            rad.push((0.29 - 0.12 * Math.pow(t, 0.6)) * (i % 2 ? 1.08 : 0.96) + (t < 0.1 ? (0.1 - t) * 1.5 : 0) + (t > 0.9 ? (t - 0.9) * 1.1 : 0));
          }
          wood.at(0, 0, 0).color(0.56, 0.47, 0.38).tube(pts, rad, 10);
          const top = pts[N];
          for (let f = 0; f < 22; f++) {
            const tier = f < 8 ? 0 : f < 18 ? 1 : 2, a = (tier === 0 ? f / 8 : tier === 1 ? (f - 8) / 10 : (f - 18) / 4) * TAU + r() * 0.45 + tier * 0.37;
            const up = tier === 0 ? 0.85 + r() * 0.55 : tier === 1 ? 0.2 + r() * 0.4 : -1.0 - r() * 0.4;
            const len = (tier === 0 ? 2.5 : tier === 1 ? 3.2 : 2.2) + r() * 0.8, wd = tier === 2 ? 0.7 : 1.15, droop = tier === 0 ? 0.2 : tier === 1 ? 0.3 : 0.1;
            const tint = tier === 2 ? [1.25, 0.8, 0.4] : tier === 0 ? [1.0 + r() * 0.2, 1.2, 0.7] : [0.82 + r() * 0.2, 1.0, 0.68];
            const cx = Math.cos(a), cz = Math.sin(a);
            leaf.at(0, 0, 0).color(tint[0], tint[1], tint[2]);
            leaf.sheet(2, 9, (u, v) => {
              const d = len * v, y = up * d - droop * d * d, wv = (u - 0.5) * wd * (0.3 + 0.7 * Math.sin(Math.min(1, v * 1.25 + 0.08) * PI)), fold = -Math.abs(u - 0.5) * 0.12 * wd;
              return [top[0] + cx * d - cz * wv, top[1] + 0.12 + y + fold, top[2] + cz * d + cx * wv, v * v * (tier === 2 ? 0.2 : 0.55)];
            });
          }
        } else if (p.type === "roofkit") {
          // What people keep on a flat roof: a stair-head room, water jars, a line of washing between two poles.
          const x0 = p.x - p.hx, z0 = p.z - p.hz, at = (u, v) => [x0 + u * p.hx * 2, z0 + v * p.hz * 2];
          const [sx, sz] = at(0.2 + r() * 0.6, 0.2 + r() * 0.6), sw = 1.0 + r() * 0.8, sh = 1.9 + r() * 0.5;
          paint.at(sx, p.y, sz, r() < 0.5 ? 0 : PI / 2).color(0.8 + r() * 0.1, 0.74 + r() * 0.08, 0.62 + r() * 0.08).box(-sw, 0, -1.1, sw, sh, 1.1);
          paint.color(0.66, 0.6, 0.5).box(-sw - 0.1, sh, -1.2, sw + 0.1, sh + 0.12, 1.2).color(0.12, 0.1, 0.08).box(-0.4, 0, 1.1, 0.4, 1.7, 1.13);
          for (let i = 0; i < 3; i++) { const [jx, jz] = at(r(), r()), k = 0.7 + r() * 0.6; paint.at(jx, p.y, jz, 0, 0, 0, k).color(0.62 + r() * 0.1, 0.34 + r() * 0.1, 0.2).lathe([[0.16, 0], [0.3, 0.2], [0.34, 0.45], [0.24, 0.75], [0.14, 0.86], [0.17, 0.92]], 9); }
          const [ax0, az0] = at(0.08, 0.15 + r() * 0.7), [ax1, az1] = at(0.92, 0.15 + r() * 0.7), py = p.y + 2.2;
          wood.at(0, 0, 0).color(0.5, 0.42, 0.34); pole(wood, [ax0, p.y, az0], [ax0, py + 0.15, az0], 0.04); pole(wood, [ax1, p.y, az1], [ax1, py + 0.15, az1], 0.04); pole(wood, [ax0, py, az0], [ax1, py, az1], 0.014);
          const n = 3 + r.int(3), dx = ax1 - ax0, dz = az1 - az0, L = Math.hypot(dx, dz);
          for (let i = 0; i < n; i++) {
            const t0 = (i + 0.2 + r() * 0.2) / n, wdt = (0.45 + r() * 0.25) / n, len = 0.9 + r() * 0.7, d = r() < 0.5 ? DYES[r.int(4)] : [0.86, 0.84, 0.78];
            cloth.at(0, 0, 0).color(d[0], d[1], d[2]);
            cloth.sheet(3, 4, (u, v) => { const t = t0 + wdt * u; return [ax0 + dx * t, py - len * v - Math.sin(t * PI) * 0.06, az0 + dz * t + Math.sin(u * 7 + i) * 0.04 * v, v * v]; }, wdt * L, len);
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
    const LOOKS = [[[0.31, 0.235, 0.16], [0.33, 0.115, 0.075]], [[0.075, 0.078, 0.086], [0.1, 0.14, 0.26]]];     // glove and sleeve. Raiders: worn tan leather, khaki. Wardens: black, navy.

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
      g.color(cuff[0] * 0.78, cuff[1] * 0.78, cuff[2] * 0.78).mat(0.9, -2).tube([P[2], P[3]], [0.0343, 0.0352], 18);
      g.color(cuff).mat(0.92, -2).tube(P.slice(2), [0.0335, 0.0344, 0.0338, 0.0352, 0.0366, 0.039, 0.043, 0.047], 18);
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
          pose: { pos: [0.08, -0.154, -0.225], rot: [-0.018, 0.092, 0.045] }, grip: [-0.012, 0.022, 1.2], support: ["guard", 0, -0.032, -0.31], magAt: [0, -0.215, -0.15] };
      },
      // The Wardens' rifle: aluminium and polymer, a flat top, a round handguard.
      halberd() {
        const b = GB(), mag = GB(), bolt = GB();
        b.color(0.165, 0.17, 0.18).mat(0.42, 0.45);
        const up = [[-0.018, 0.012], [0.018, 0.012], [0.02, 0.022], [0.02, 0.05], [0.014, 0.062], [-0.014, 0.062], [-0.02, 0.05], [-0.02, 0.022]];
        b.loft([[0.085, up], [-0.13, up], [-0.14, scaleP(up, 0.9, 0.92, 0, 0.002)]]);
        const lo = [[-0.017, -0.022], [0.017, -0.022], [0.019, -0.012], [0.019, 0.014], [-0.019, 0.014], [-0.019, -0.012]];
        b.loft([[0.085, lo], [-0.05, lo], [-0.06, [[-0.016, -0.06], [0.016, -0.06], [0.018, -0.05], [0.018, 0.014], [-0.018, 0.014], [-0.018, -0.05]]], [-0.125, [[-0.016, -0.06], [0.016, -0.06], [0.018, -0.05], [0.018, 0.014], [-0.018, 0.014], [-0.018, -0.05]]], [-0.132, lo]]);
        b.cbox(-0.0105, 0.062, -0.127, 0.0105, 0.064, 0.074, 0.0008); for (let z = 0.07; z > -0.125; z -= 0.01) b.cbox(-0.0092, 0.064, z - 0.0027, 0.0092, 0.0664, z + 0.0027, 0.0006);                // rail
        b.color(0.02, 0.02, 0.022).mat(0.6, 0).cbox(0.0196, 0.03, -0.09, 0.0208, 0.046, -0.02, 0.0005);                                // port cover
        b.color(STEEL_L).mat(0.4, 1).rod(0.022, 0.024, 0.01, 0.02, 0.006, 8);                                                           // forward assist
        b.color(0.165, 0.17, 0.18).mat(0.42, 0.45).rod(0, 0.04, 0.085, 0.2, 0.014, 10);                                                  // buffer tube
        b.color(POLY).mat(0.62, 0);
        b.loft([[0.14, rr(-0.019, -0.03, 0.019, 0.056, 0.008, 3)], [0.24, rr(-0.02, -0.062, 0.02, 0.056, 0.008, 3)], [0.3, rr(-0.02, -0.078, 0.02, 0.054, 0.008, 3)], [0.308, rr(-0.019, -0.076, 0.019, 0.05, 0.007, 3)]], true);
        b.at(0, -0.02, 0.04, 0, 1.25 - PI, 0).loft([[0, rr(-0.014, -0.02, 0.014, 0.019, 0.008, 3)], [-0.06, rr(-0.0155, -0.022, 0.0155, 0.02, 0.008, 3)], [-0.098, rr(-0.016, -0.022, 0.016, 0.021, 0.008, 3)]], true).at(0, 0, 0);
        // Handguard: a ribbed tube.
        b.color(POLY_L).mat(0.6, 0);
        b.rod(0, 0.03, -0.14, -0.15, 0.03, 12);
        for (let i = 0; i < 9; i++) b.rod(0, 0.03, -0.152 - i * 0.027, -0.175 - i * 0.027, 0.0275 - (i % 2) * 0.0018, 12);
        b.color(STEEL).mat(0.4, 0.3);
        b.rod(0, 0.03, -0.395, -0.54, 0.0085, 10); b.rod(0, 0.03, -0.54, -0.59, 0.011, 10); b.color(0.01, 0.01, 0.01).mat(0.9, 0).rod(0, 0.03, -0.589, -0.5915, 0.0058, 8);
        b.color(0.165, 0.17, 0.18).mat(0.42, 0.45);
        b.loft([[-0.42, [[-0.01, 0.03], [0.01, 0.03], [0.004, 0.092], [-0.004, 0.092]]], [-0.45, [[-0.01, 0.03], [0.01, 0.03], [0.004, 0.092], [-0.004, 0.092]]]]); b.cbox(-0.0012, 0.09, -0.438, 0.0012, 0.099, -0.432, 0.0003);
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
          pose: { pos: [0.08, -0.164, -0.235], rot: [-0.018, 0.092, 0.045] }, grip: [-0.02, 0.04, 1.25], support: ["guard", 0, -0.002, -0.27], magAt: [0, -0.215, -0.1] };
      },
      // The sidearm: polymer frame, steel slide.
      pistol(heavy) {
        const b = GB(), mag = GB(), bolt = GB(), L = heavy ? 1.28 : 1, W = heavy ? 1.2 : 1;
        b.color(POLY).mat(0.6, 0);
        b.loft([[0.03, rr(-0.0135 * W, -0.012, 0.0135 * W, 0.016, 0.004, 2)], [-0.13 * L, rr(-0.0135 * W, -0.01, 0.0135 * W, 0.016, 0.004, 2)], [-0.14 * L, rr(-0.012 * W, -0.006, 0.012 * W, 0.016, 0.003, 2)]], true);
        b.at(0, -0.008, 0.012, 0, 1.36 - PI, 0).loft([[0.004, rr(-0.014 * W, -0.024, 0.014 * W, 0.02, 0.008, 3)], [-0.05, rr(-0.0148 * W, -0.026, 0.0148 * W, 0.021, 0.009, 3)], [-0.09, rr(-0.015 * W, -0.027, 0.015 * W, 0.022, 0.009, 3)]], true).at(0, 0, 0);
        if (heavy) { b.color(STEEL).mat(0.4, 0.3).cbox(-0.0125, -0.014, -0.176, 0.0125, 0.012, -0.05, 0.004); b.color(0.01, 0.01, 0.01).mat(0.9, 0); for (const z of [-0.1, -0.115, -0.13]) b.cbox(-0.0045, 0.0492, z - 0.004, 0.0045, 0.0508, z + 0.004, 0.0004); b.color(POLY).mat(0.6, 0); }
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
        mag.color(0.08, 0.083, 0.088).mat(0.45, 0.3).at(0, -0.008, 0.012, 0, 1.36 - PI, 0).cbox(-0.0105 * W, -0.016, -0.094, 0.0105 * W, 0.012, 0.0, 0.002).color(0.05, 0.052, 0.056).cbox(-0.014 * W, -0.022, -0.1, 0.014 * W, 0.018, -0.09, 0.003).at(0, 0, 0);
        return { body: b, mag, bolt, muzzle: [0, heavy ? 0.03 : 0.032, -0.15 * L], port: [0.018, 0.04, -0.03], boltTravel: 0.045, slide: true,
          pose: { pos: [0.074, -0.152, -0.55], rot: [-0.005, 0.088, 0.035] }, grip: [-0.008, 0.012, 1.36], support: ["support"], magAt: [0, -0.108, 0.032] };
      },
      hammer() { return GUNS.pistol(true); },
      // The SMG: short, boxy, a long straight magazine ahead of the grip.
      wasp() {
        const b = GB(), mag = GB(), bolt = GB();
        b.color(0.16, 0.165, 0.175).mat(0.42, 0.45);
        b.loft([[0.1, rr(-0.019, -0.01, 0.019, 0.056, 0.006, 2)], [-0.2, rr(-0.019, -0.01, 0.019, 0.056, 0.006, 2)], [-0.215, rr(-0.016, -0.004, 0.016, 0.05, 0.005, 2)]], true);
        b.cbox(-0.0095, 0.056, -0.19, 0.0095, 0.0578, 0.085, 0.0008); for (let z = 0.08; z > -0.19; z -= 0.01) b.cbox(-0.0085, 0.0578, z - 0.0027, 0.0085, 0.0602, z + 0.0027, 0.0006);
        b.color(POLY).mat(0.62, 0);
        b.at(0, -0.01, 0.05, 0, 1.3 - PI, 0).loft([[0, rr(-0.014, -0.02, 0.014, 0.019, 0.008, 3)], [-0.095, rr(-0.0155, -0.022, 0.0155, 0.021, 0.008, 3)]], true).at(0, 0, 0);
        b.at(0, -0.01, -0.16, 0, 1.5 - PI, 0).loft([[0, rr(-0.013, -0.016, 0.013, 0.016, 0.007, 3)], [-0.08, rr(-0.014, -0.017, 0.014, 0.017, 0.007, 3)]], true).at(0, 0, 0);
        b.loft([[0.1, rr(-0.016, 0.0, 0.016, 0.05, 0.005, 2)], [0.13, rr(-0.014, 0.004, 0.014, 0.046, 0.005, 2)]], true);
        b.color(STEEL).mat(0.4, 0.3).rod(0, 0.026, -0.2, -0.3, 0.0125, 10); b.rod(0, 0.026, -0.3, -0.33, 0.009, 10); b.color(0.01, 0.01, 0.01).mat(0.9, 0).rod(0, 0.026, -0.329, -0.3315, 0.0052, 8);
        b.color(0.16, 0.165, 0.175).mat(0.42, 0.45).cbox(-0.004, 0.062, -0.185, 0.004, 0.084, -0.17, 0.001); b.cbox(-0.011, 0.062, 0.06, 0.011, 0.07, 0.085, 0.002); b.cbox(-0.011, 0.07, 0.07, -0.007, 0.086, 0.08, 0.001); b.cbox(0.007, 0.07, 0.07, 0.011, 0.086, 0.08, 0.001);
        b.color(0.02, 0.02, 0.022).mat(0.6, 0).cbox(0.0186, 0.026, -0.1, 0.0198, 0.044, -0.03, 0.0005);
        b.color(STEEL).mat(0.45, 0.3).sweep([[-0.01, -0.02], [-0.045, -0.02], [-0.05, 0.02], [-0.03, 0.045], [-0.01, 0.045]], [[-0.007, -0.0012], [0.007, -0.0012], [0.007, 0.0012], [-0.007, 0.0012]]);
        mag.color(0.09, 0.093, 0.098).mat(0.5, 0.3).cbox(-0.0115, -0.2, -0.105, 0.0115, -0.01, -0.062, 0.002).color(0.06, 0.063, 0.068).cbox(-0.014, -0.208, -0.108, 0.014, -0.198, -0.059, 0.002);
        bolt.color(STEEL_L).mat(0.3, 1).cbox(0.012, 0.028, -0.1, 0.0186, 0.042, -0.03, 0.001); bolt.rod(0.026, 0.035, -0.07, -0.055, 0.0048, 8);
        return { body: b, mag, bolt, muzzle: [0, 0.026, -0.345], port: [0.03, 0.036, -0.06], boltTravel: 0.05,
          pose: { pos: [0.078, -0.154, -0.285], rot: [-0.018, 0.088, 0.045] }, grip: [-0.01, 0.05, 1.3], support: ["fore", -0.01, -0.16, 1.5], magAt: [0, -0.208, -0.083] };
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
          pose: { pos: [0.084, -0.168, -0.2], rot: [-0.018, 0.092, 0.045] }, grip: [-0.03, 0.07, 1.25], support: ["guard", 0, -0.038, -0.24], magAt: [0, -0.08, -0.03] };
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
        support: { curl: [0.9, 1.3, 0.7], thumb: [1.0, 0.7] },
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
        const armR = armFor(d.right, two ? [0.36, -0.82, 0.44] : [0.3, -0.72, 0.62], false), armL = armFor(d.left, two ? [-0.4, -0.82, 0.4] : [-0.24, -0.82, 0.52], true);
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
      vm.flashT = 0.036; vm.boltT = 0;
      vm.flash.material.uniforms.uSeed.value = Math.random() * 100; vm.flash.rotation.z = Math.random() * TAU; vm.flash.scale.setScalar((0.46 + Math.random() * 0.22) * (w.id === "longbow" ? 1.5 : w.slot === 1 ? 0.75 : 1));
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
      // Hands are busy with the charge: the weapon hangs low until they are free again.
      vm.act = damp(vm.act || 0, e.planting >= 0 || e.defusing >= 0 ? 1 : 0, 9, dt);
      const draw = Math.max(clamp01(e.drawT / 0.45), vm.act), dr = draw * draw;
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
      gun.g.position.set(P.pos[0] + bx + vm.swayX * 0.25 + tilt * 0.006, P.pos[1] + by + breathe + vm.land * 0.05 - dr * 0.3 - tilt * 0.045 - seat * 0.006 - crouch * 0.006 + vm.swayY * 0.2 - cycle * 0.012, P.pos[2] + vm.kick * 0.05 + dr * 0.05 + boltBack * 0.008 + tilt * 0.02);
      gun.g.rotation.set(P.rot[0] + vm.rotK * 0.045 - dr * 1.0 - tilt * 0.06 + seat * 0.02 + vm.swayY * 0.9 + vm.land * 0.2 + cycle * 0.05, P.rot[1] + vm.yawK + vm.swayX * 1.1 + tilt * 0.16,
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
        vm.flash.material.uniforms.uPow.value = clamp01(vm.flashT / 0.036);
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
    function bodyGeometry(team, alt) {
      const g = GB(), R = team === TEAM_R, B = BONE;
      // Raiders wear madder red, so they stand out against plaster as strongly as the Wardens' indigo does.
      const C = R ? { jacket: alt ? [0.3, 0.115, 0.075] : [0.37, 0.13, 0.08], pants: alt ? [0.2, 0.18, 0.14] : [0.16, 0.13, 0.1], gear: [0.11, 0.08, 0.055], accent: [0.8, 0.4, 0.035], boot: [0.2, 0.14, 0.09], skin: alt ? [0.42, 0.28, 0.2] : [0.5, 0.34, 0.24], wrap: [0.64, 0.56, 0.42] }
        : { jacket: alt ? [0.12, 0.17, 0.3] : [0.1, 0.14, 0.26], pants: [0.075, 0.095, 0.155], gear: [0.07, 0.075, 0.085], accent: [0.13, 0.27, 0.74], boot: [0.05, 0.05, 0.058], skin: alt ? [0.43, 0.3, 0.22] : [0.55, 0.4, 0.31], wrap: [0.14, 0.145, 0.16] };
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
      up().loft([[1.2, el(0.173, 0.121, 0.115)], [1.3, el(0.192, 0.128, 0.118)], [1.4, el(0.208, 0.125, 0.12)], [1.455, el(0.2, 0.108, 0.114)], [1.492, el(0.11, 0.078, 0.092)], [1.515, el(0.062, 0.058, 0.062)]], true);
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
        up().loft([[1.12, el(0.178, 0.134, 0.13)], [1.24, el(0.188, 0.142, 0.134)], [1.36, el(0.2, 0.142, 0.136)], [1.4, el(0.192, 0.128, 0.13)]], true);
        g.skin(B.chest);
        for (const x of [-0.09, -0.028, 0.034, 0.096]) g.cbox(x - 0.027, 1.16, -0.178, x + 0.027, 1.262, -0.136, 0.006).cbox(x - 0.028, 1.25, -0.182, x + 0.028, 1.272, -0.136, 0.004);
        for (const sx of [-1, 1]) g.at(sx * 0.115, 0, 0, 0, 0, 0).cbox(-0.024, 1.38, -0.1, 0.024, 1.478, 0.1, 0.012).at(0, 0, 0);   // straps over the shoulders
        if (!alt) g.skin(B.pelvis).color(C.gear[0] * 1.5, C.gear[1] * 1.5, C.gear[2] * 1.5).mat(0.7, 0).cbox(-0.235, 0.82, -0.02, -0.165, 0.97, 0.1, 0.014);
        else { g.skin(B.chest).color(C.wrap).mat(0.9, CLOTH).cbox(-0.15, 1.16, 0.136, 0.15, 1.3, 0.2, 0.03); }     // a bedroll across the back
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
        const T = sx < 0 ? B.thighL : B.thighR, S = T + 1, F = T + 2, x = sx * 0.095, A = sx < 0 ? B.armL : B.armR, ax = sx * 0.2;
        // Leg: one sleeve of cloth from the hip to the boot, bending at the knee. Thigh, knee and calf each have their own swell.
        g.mat(0.9, CLOTH).color(C.pants).skin(T, S, (X, y) => (0.54 - y) / 0.08);
        g.tube([[x, 0.99, 0.004], [x, 0.93, 0.004], [x * 1.02, 0.84, 0], [x * 1.02, 0.72, -0.006], [x, 0.6, -0.01], [x, 0.52, -0.014], [x, 0.47, -0.008], [x, 0.4, 0.008], [x, 0.31, 0.014], [x, 0.24, 0.008], [x, 0.2, 0.004]],
          R ? [0.06, 0.1, 0.103, 0.097, 0.085, 0.078, 0.074, 0.076, 0.076, 0.07, 0.062] : [0.06, 0.097, 0.098, 0.09, 0.078, 0.072, 0.068, 0.07, 0.069, 0.062, 0.056], 10, [1, 0, 0]);
        if (!R) { g.skin(S).color(C.gear).mat(0.6, 0).at(x, 0.505, 0).cbox(-0.044, -0.062, -0.1, 0.044, 0.058, -0.064, 0.013).at(0, 0, 0); }
        // Boot: a shaft that bends at the ankle, and a foot with a heel, an instep and a rounded toe.
        g.color(C.boot).mat(0.5, 0).skin(S, F, (X, y) => (0.15 - y) / 0.07);
        g.tube([[x, 0.285, 0.006], [x, 0.25, 0.006], [x, 0.17, 0.004], [x, 0.1, 0.002], [x, 0.06, 0]], [0.054, 0.062, 0.058, 0.056, 0.05], 10, [1, 0, 0]);
        const sole = [C.boot[0] * 0.45, C.boot[1] * 0.45, C.boot[2] * 0.45];
        g.skin(F).shade((px, py) => (py < 0.024 ? sole : C.boot)).at(x, 0, 0);
        g.loft([[0.086, rr(-0.04, 0, 0.04, 0.075, 0.018, 3)], [0.06, rr(-0.047, 0, 0.047, 0.104, 0.024, 3)], [0.01, rr(-0.05, 0, 0.05, 0.122, 0.028, 3)], [-0.05, rr(-0.054, 0, 0.054, 0.108, 0.03, 3)],
          [-0.11, rr(-0.057, 0, 0.057, 0.09, 0.03, 3)], [-0.165, rr(-0.056, 0, 0.056, 0.08, 0.03, 3)], [-0.2, rr(-0.05, 0, 0.05, 0.072, 0.03, 3)], [-0.218, rr(-0.036, 0.004, 0.036, 0.056, 0.022, 3)]], true);
        g.shade(null).at(0, 0, 0);
        // Arm, with a ball at the shoulder so no gap ever opens there.
        g.mat(0.9, CLOTH).color(C.jacket).skin(B.chest).at(ax * 0.955, 1.428, 0).lathe([[0, -0.062], [0.036, -0.052], [0.056, -0.027], [0.061, 0], [0.056, 0.027], [0.036, 0.052], [0, 0.062]], 10).at(0, 0, 0);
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
      // A brow that shades the eyes, the eyes themselves, the bridge of the nose: enough of a face to meet.
      const dk = [C.skin[0] * 0.5, C.skin[1] * 0.46, C.skin[2] * 0.42];
      g.color(dk).at(0, 1.713, -0.108).cbox(-0.062, -0.009, -0.014, 0.062, 0.008, 0.006, 0.004);
      g.at(0, 1.684, -0.116).cbox(-0.0105, -0.02, -0.01, 0.0105, 0.02, 0.006, 0.005);
      for (const sx of [-1, 1]) {
        g.color(dk[0] * 0.6, dk[1] * 0.6, dk[2] * 0.6).at(sx * 0.036, 1.695, -0.1055, sx * -0.34, 0, 0).cbox(-0.02, -0.0095, -0.004, 0.02, 0.0095, 0.003, 0.003);
        g.color(0.78, 0.76, 0.7).mat(0.35, 0).at(sx * 0.036, 1.695, -0.1075, sx * -0.34, 0, 0).cbox(-0.0135, -0.0052, -0.004, 0.0135, 0.0052, 0.003, 0.002);
        g.color(0.05, 0.035, 0.025).mat(0.2, 0).at(sx * 0.034, 1.695, -0.1092, sx * -0.34, 0, 0).cbox(-0.0052, -0.0052, -0.004, 0.0052, 0.0052, 0.003, 0.0015);
      }
      g.mat(0.7, 0);
      g.at(0, 0, 0);
      if (R) {
        // A scarf over the nose and mouth, bunched at the neck; a saffron wrap on the head with its tail down the back.
        const scarf = alt ? C.accent : C.wrap, turban = alt ? C.wrap : C.accent, band = alt ? C.accent : [C.accent[0] * 0.8, C.accent[1] * 0.8, C.accent[2] * 0.8];
        g.color(scarf).mat(0.9, CLOTH);
        head().lathe([[0.066, 1.505], [0.072, 1.55], [0.084, 1.59], [0.097, 1.64], [0.1, 1.668], [0.095, 1.674]], 14);
        g.skin(B.chest, B.head, (x, y) => (y - 1.47) / 0.08).at(0, 0, 0).lathe([[0.066, 1.462], [0.098, 1.478], [0.108, 1.51], [0.094, 1.545], [0.07, 1.552]], 14);
        g.skin(B.head).color(turban);
        head().lathe([[0.096, 1.714], [0.112, 1.714], [0.118, 1.745], [0.113, 1.78], [0.099, 1.806], [0.074, 1.83], [0.038, 1.845], [0.0, 1.848]], 14);
        g.color(band).at(0, 1.75, -0.012, 0, 0.1, 0.3, [1, 1, 1.13]).lathe([[0.112, -0.016], [0.125, 0], [0.112, 0.016]], 14);
        g.at(0, 1.765, -0.012, 0, -0.08, -0.22, [1, 1, 1.13]).lathe([[0.108, -0.014], [0.121, 0], [0.108, 0.014]], 14);
        g.color(turban[0] * 0.9, turban[1] * 0.9, turban[2] * 0.9).skin(B.chest, B.head, (x, y) => (y - 1.5) / 0.14).at(-0.04, 1.49, 0.112, 0, -0.1, 0.05).cbox(-0.034, 0, -0.007, 0.034, 0.22, 0.007, 0.004);
      } else {
        // A balaclava with the eyes open, goggles pushed up or worn, a helmet or a soft cap, always the indigo band.
        g.color(C.wrap).mat(0.85, CLOTH);
        head().lathe([[0.062, 1.5], [0.07, 1.55], [0.082, 1.59], [0.095, 1.64], [0.098, 1.676], [0.094, 1.681]], 14);
        head().lathe([[0.093, 1.716], [0.096, 1.72], [0.094, 1.76], [0.07, 1.8], [0.0, 1.82]], 14);
        if (!alt) {
          g.color(0.2, 0.21, 0.23).mat(0.5, 0).at(0, 1.696, -0.1).cbox(-0.07, -0.024, -0.03, 0.07, 0.024, 0.0, 0.009);              // frame
          g.color(0.32, 0.42, 0.56).mat(0.06, 1).at(0, 1.696, -0.131).cbox(-0.06, -0.016, -0.004, -0.006, 0.016, 0.002, 0.005).cbox(0.006, -0.016, -0.004, 0.06, 0.016, 0.002, 0.005);   // lenses
          g.color(0.05, 0.05, 0.056).mat(0.7, 0); head().lathe([[0.094, 1.684], [0.101, 1.69], [0.101, 1.706], [0.094, 1.712]], 14);
          g.color(0.09, 0.11, 0.17).mat(0.45, 0);
          head().lathe([[0.104, 1.694], [0.118, 1.698], [0.123, 1.737], [0.118, 1.787], [0.1, 1.828], [0.064, 1.857], [0.0, 1.868]], 14);
          g.color(C.accent).mat(0.6, 0); head().lathe([[0.119, 1.704], [0.1255, 1.712], [0.1265, 1.744], [0.1225, 1.754]], 14);
          g.color(0.09, 0.11, 0.17).mat(0.45, 0).at(0, 1.709, -0.13).cbox(-0.07, -0.006, -0.03, 0.07, 0.008, 0.01, 0.004);
        } else {
          g.color(C.accent).mat(0.9, CLOTH);
          head().lathe([[0.097, 1.72], [0.108, 1.728], [0.112, 1.756], [0.1, 1.792], [0.06, 1.822], [0.0, 1.83]], 14);
          g.color(C.accent[0] * 0.75, C.accent[1] * 0.75, C.accent[2] * 0.75).at(0, 1.724, -0.118).cbox(-0.066, -0.005, -0.05, 0.066, 0.006, 0.012, 0.004);         // the cap's peak
          g.color(0.2, 0.21, 0.23).mat(0.5, 0).at(0, 1.775, -0.085, 0, -0.5, 0).cbox(-0.062, -0.018, -0.02, 0.062, 0.018, 0.0, 0.008);                              // goggles pushed up
        }
      }
      g.at(0, 0, 0);
      const look = LOOKS[team], shape = Object.assign({ noArm: true }, vm.shapes.grip);
      const hr = handGeometry(look[0], look[1], shape), hl = mirrorX(handGeometry(look[0], look[1], Object.assign({ noArm: true }, vm.shapes.guard)));
      return mergeGeos([{ geo: g.build() }, { geo: hr, off: BIND[B.handR], bone: B.handR }, { geo: hl, off: BIND[B.handL], bone: B.handL }]);
    }

    const chars = [], UP = V3(0, 1, 0);
    const _t = Array.from({ length: 24 }, () => V3()), _mf = new THREE.Matrix4(), _mr = new THREE.Matrix4();
    function buildChars() {
      const geoSets = [[bodyGeometry(TEAM_R, false), bodyGeometry(TEAM_W, false)], [bodyGeometry(TEAM_R, true), bodyGeometry(TEAM_W, true)]];
      const guns = {}; for (const id of WEAPON_IDS) guns[id] = vm.guns[id].d.world;
      for (const e of ents) {
        const geos = geoSets[e.slot & 1];       // the two on a side are not twins
        const bones = BIND.map(() => { const b = new THREE.Bone(); b.matrixAutoUpdate = false; return b; });
        const skeleton = new THREE.Skeleton(bones, BIND.map(p => new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2])));
        const mat = dynMaterial({ vcol: true, vmat: true, fill: true }), mesh = new THREE.SkinnedMesh(geos[0], mat);
        mesh.bind(skeleton, new THREE.Matrix4()); mesh.frustumCulled = false; mesh.visible = false; mesh.matrixAutoUpdate = false; scene.add(mesh);
        const gun = new THREE.Mesh(guns.pistol, dynMaterial({ vcol: true, vmat: true, fill: true })); gun.frustumCulled = false; gun.matrixAutoUpdate = false; gun.visible = false; scene.add(gun);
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
      const fall = dead ? clamp01(e.dieT / 0.75) : 0, fk = fall * fall * (3 - 2 * fall), buckle = dead ? Math.sin(Math.min(1, e.dieT / 0.5) * PI) * 0.3 : 0, dv = (e.slot + G.round) % 3;
      c.kick = damp(c.kick, 0, 16, dt);
      const bob = (1 - Math.abs(Math.cos(c.phase))) * 0.04 * mv * (1 - c.air);
      const P = c.P.set(x, y + 0.885 - cr * 0.36 - bob - buckle + c.air * 0.03, z).addScaledVector(r, Math.sin(c.phase) * 0.02 * mv).addScaledVector(f, -0.02 - cr * 0.06 + c.act * 0.1);
      setBone(bn[B.root], _t[3].set(x, y, z), r, UP, _t[4].copy(f).multiplyScalar(-1));
      setBone(bn[B.pelvis], P, r, UP, _t[4]);
      // Spine, chest and head lean with the stride, the crouch and the aim.
      const lean = 0.08 + cr * 0.3 + clamp(vf, -3, 6) * 0.034 - pitch * 0.28 + c.act * 0.45, Ys = _t[5], Zs = _t[6];
      leanFrame(UP, f, lean, Ys, Zs);
      const spineO = _t[7].copy(P).addScaledVector(UP, 0.08); setBone(bn[B.spine], spineO, r, Ys, Zs);
      const Yc = _t[8], Zc = _t[9]; leanFrame(UP, fc, lean + 0.06 + cr * 0.12 - pitch * 0.22, Yc, Zc);
      const chestO = _t[10].copy(spineO).addScaledVector(Ys, 0.2); setBone(bn[B.chest], chestO, rc, Yc, Zc);
      const fh = _t[11].set(-Math.sin(e.yaw), 0, -Math.cos(e.yaw)), rh = _t[12].set(Math.cos(e.yaw), 0, -Math.sin(e.yaw)), Yh = _t[13], Zh = _t[14];
      leanFrame(UP, fh, 0.05 - pitch * 0.85 + c.act * 0.4 + fk * 0.2 + Math.sin(c.phase * 2) * 0.03 * mv, Yh, Zh);
      const headO = _t[15].copy(chestO).addScaledVector(Yc, 0.28); setBone(bn[B.head], headO, rh, Yh, Zh);
      // The weapon points where its owner looks.
      const rl = e.reloadT > 0 ? 1 - e.reloadT / w.reload : -1, tilt = rl >= 0 ? track([[0, 0], [0.12, 1], [0.75, 1], [0.9, 0]], rl) : 0;
      c.ready = damp(c.ready || 0, sp > 3.4 && simTime - (c.shotAt || -9) > 0.8 && rl < 0 && !dead ? 1 : 0, 7, dt);
      const gp = pitch + tilt * 0.3 - c.kick * 0.02 - c.ready * 0.45, cp = Math.cos(gp), a = c.a.set(-Math.sin(e.yaw) * cp, Math.sin(gp), -Math.cos(e.yaw) * cp);
      const Zg = c.Zg.copy(a).multiplyScalar(-1), Xg = c.Xg.copy(rh), Yg = c.Yg.crossVectors(Zg, Xg), gunO = c.gunO.copy(chestO);
      if (long) gunO.addScaledVector(rc, 0.085).addScaledVector(Yc, 0.178 - tilt * 0.05 - c.ready * 0.1).addScaledVector(a, 0.2 - c.kick * 0.03 - c.ready * 0.02).addScaledVector(fc, c.ready * 0.06);
      else gunO.addScaledVector(rc, 0.03).addScaledVector(Yc, 0.2 - tilt * 0.06 - c.ready * 0.16).addScaledVector(a, 0.5 - c.kick * 0.04 - tilt * 0.12 - c.ready * 0.14);
      // Arms: wrists where the hands sit on the weapon, elbows down and out.
      const gs = (p, out) => out.copy(gunO).addScaledVector(Xg, p[0]).addScaledVector(Yg, p[1]).addScaledVector(Zg, p[2]);
      const hold = (1 - c.act) * (1 - fk);
      for (let k = 0; k < 2; k++) {
        const sx = k ? 1 : -1, A = k ? B.armR : B.armL, hp = k ? gd.right : gd.left, hf = k ? gd.rightF : gd.leftF;
        const S = _t[16].copy(chestO).addScaledVector(rc, sx * 0.205).addScaledVector(Yc, 0.2), W = gs(hp.pos, _t[17]);
        if (!k && rl >= 0) { const tm = track([[0.06, 0], [0.22, 1], [0.7, 1], [0.86, 0]], rl), dip = track([[0.24, 0], [0.38, 1], [0.5, 1], [0.66, 0]], rl); W.lerp(gs(gd.lhMag, _t[18]), tm).addScaledVector(UP, -0.22 * dip); }
        // Hands that are not on the weapon: down to the charge, or loose at the sides.
        if (hold < 0.999) { const rest = _t[18]; if (c.act > 0.01 && !dead) rest.set(x, y + 0.2, z).addScaledVector(f, 0.42).addScaledVector(r, sx * 0.09);
          else if (dv === 0) rest.copy(S).addScaledVector(UP, -0.22 - k * 0.2).addScaledVector(r, sx * (0.44 - k * 0.2)).addScaledVector(f, 0.12);
          else if (dv === 1) rest.copy(S).addScaledVector(UP, k ? 0.3 : -0.1).addScaledVector(r, sx * 0.24).addScaledVector(f, 0.3);
          else rest.copy(S).addScaledVector(UP, -0.4).addScaledVector(r, k ? -0.12 : -0.3).addScaledVector(f, k ? 0.3 : 0.1);
          W.lerp(rest, 1 - hold); }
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
        let along = half * Math.cos(ph) * mv, lift = swing * (0.07 + 0.035 * sp) * mv; const mvInv = 1 - mv * 0.5;
        const tuck = c.air; along = lerp(along, k ? -0.16 : 0.14, tuck); lift = lerp(lift, k ? 0.2 : 0.12, tuck);
        if (dead && k && dv !== 1) lift += 0.1 * fk;                                    // one knee stays up
        const foot = _t[16].set(x, y + lift, z).addScaledVector(r, sx * (0.105 + 0.045 * idle)).addScaledVector(md, along).addScaledVector(f, (idle * (k ? -0.17 : 0.17) + cr * (k ? -0.14 : 0.14) * mvInv) * (1 - c.act * 0.6));
        const ankle = _t[17].copy(foot).addScaledVector(UP, 0.09), hip = _t[22].copy(P).addScaledVector(r, sx * 0.095).addScaledVector(UP, -0.02), K = _t[5];
        const pole = _t[6].copy(f).addScaledVector(r, sx * (0.28 - 0.2 * cr)).addScaledVector(UP, 0.15);
        ik2(hip, ankle, L_THIGH, L_SHIN, pole, K);
        const X = _t[23], Y = _t[18], Z = _t[19], d1 = _t[21].subVectors(K, hip).normalize(); limbFrame(d1, back, X, Y, Z); setBone(bn[T], hip, X, Y, Z);
        const d2 = _t[21].subVectors(ankle, K).normalize(); limbFrame(d2, back, X, Y, Z); setBone(bn[T + 1], K, X, Y, Z);
        // Toes down while the foot is in the air, flat when it is planted.
        leanFrame(UP, f, Math.min(0.7, lift * 5) + tuck * 0.3, Y, Z); setBone(bn[T + 2], ankle, r, Y, Z);
      }
      // Going over: the whole pose turns about the heels and settles on its back.
      if (fk > 0) {
        const side = (e.slot & 1 ? 1 : -1) * 0.5;
        // On the back, on the face, or onto one side.
        _mf.makeTranslation(x, y + fk * (dv === 2 ? 0.2 : 0.125), z);
        if (dv === 2) _mr.makeRotationAxis(f, fk * side * 2 * (PI / 2 - 0.08)); else _mr.makeRotationAxis(r, fk * (dv === 1 ? -1 : 1) * (PI / 2 - 0.05));
        _mf.multiply(_mr); _mr.makeRotationY(fk * side); _mf.multiply(_mr); _mr.makeTranslation(-x, -y, -z); _mf.multiply(_mr);
        for (let i = 0; i < bn.length; i++) bn[i].matrixWorld.premultiply(_mf);
      }
      c.skeleton.update();
      // The weapon itself, and where its muzzle is for the flash and the tracer.
      c.gun.matrix.makeBasis(Xg, Yg, Zg).setPosition(gunO);
      if (fk > 0) { _mr.makeRotationAxis(Zg, fk * 1.4); c.gun.matrix.multiply(_mr); c.gun.matrix.elements[13] = lerp(gunO.y, y + 0.05, fk); }
      c.gun.matrixWorldNeedsUpdate = true;
      gs(gd.muzzle, c.muzzle);
    }
    bus.on("shot", (e) => { const c = chars[e.slot]; if (c) { c.kick = 1; c.flashT = 0.05; c.shotAt = simTime; } });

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
      g.color(0.72, 0.06, 0.04).mat(0.7, 0);
      for (const [x, y] of [[-0.043, 0.022], [0, 0.022], [0.043, 0.022], [-0.0215, 0.059], [0.0215, 0.059]]) { g.rod(x, y, -0.115, 0.115, 0.021, 8); }
      g.color(0.75, 0.7, 0.6).mat(0.9, 0); for (const [x, y] of [[-0.043, 0.022], [0, 0.022], [0.043, 0.022], [-0.0215, 0.059], [0.0215, 0.059]]) for (const z of [-0.117, 0.117]) g.rod(x, y, z - 0.002, z + 0.002, 0.0195, 8);
      g.color(0.95, 0.7, 0.06).mat(0.6, 0);
      for (const z of [-0.07, 0.07]) g.loft([[z - 0.012, [[-0.066, 0], [0.066, 0], [0.068, 0.03], [0.045, 0.082], [-0.045, 0.082], [-0.068, 0.03]]], [z + 0.012, [[-0.066, 0], [0.066, 0], [0.068, 0.03], [0.045, 0.082], [-0.045, 0.082], [-0.068, 0.03]]]]);
      g.color(0.2, 0.21, 0.23).mat(0.42, 0.3).cbox(-0.04, 0.078, -0.045, 0.04, 0.108, 0.045, 0.005);
      g.color(0.02, 0.05, 0.03).mat(0.15, 0).cbox(-0.03, 0.108, -0.03, 0.012, 0.1095, 0.03, 0.0005);
      g.color(0.09, 0.09, 0.1).mat(0.5, 0.3).rod(0.024, 0.118, -0.006, 0.006, 0.007, 8);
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
        defines: DEFINES(), transparent: true, premultipliedAlpha: true, depthWrite: false, uniforms: { uSunV: { value: V3(0, 1, 0) } },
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
uniform vec3 uSunV; varying vec2 vUv; varying vec4 vCol; varying vec3 vK;
float ph(vec2 q){ vec3 p3 = fract(vec3(q.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float pn(vec2 q){ vec2 i = floor(q), f = fract(q); f = f * f * (3.0 - 2.0 * f); return mix(mix(ph(i), ph(i + vec2(1.0, 0.0)), f.x), mix(ph(i + vec2(0.0, 1.0)), ph(i + vec2(1.0, 1.0)), f.x), f.y); }
void main(){
  vec2 p = vUv - 0.5; float r = length(p) * 2.0, kind = vK.x;
  if (kind < 0.5) {
    // Smoke, dust and powder: a rounded body with a lit side, and an edge that frays as the puff ages.
    float sd = vK.z * 13.7, n = pn(p * 5.0 + sd) * 0.55 + pn(p * 11.0 - sd) * 0.3 + pn(p * 23.0 + sd * 2.0) * 0.15;
    float body = 1.0 - r, er = mix(0.08, 0.5, vK.y * vK.y);
    float a = smoothstep(er, er + 0.3, body + (n - 0.5) * 0.7) * vCol.a;
    vec3 nrm = normalize(vec3(p * 2.2 + (n - 0.5) * 0.5, sqrt(max(0.05, 1.0 - r * r))));
    float lit = 0.62 + 0.5 * dot(nrm, uSunV) + (n - 0.5) * 0.25;
    gl_FragColor = vec4(sfOut(vCol.rgb * clamp(lit, 0.3, 1.25)) * a, a);
  } else if (kind < 1.5) {
    float a = smoothstep(0.5, 0.0, abs(p.x)) * smoothstep(0.5, 0.2, abs(p.y));
    gl_FragColor = vec4(sfOut(vCol.rgb * a * vCol.a), 0.0);
  } else if (kind < 2.5) {
    float a = pow(max(0.0, 1.0 - r), 2.2);
    gl_FragColor = vec4(sfOut(vCol.rgb * a * vCol.a), 0.0);
  } else {
    // A chip or a shard: a small hard-edged sliver, tumbling.
    if (abs(p.y) > 0.2 || abs(p.x) > 0.5) discard;
    gl_FragColor = vec4(sfOut(vCol.rgb * (0.75 + 0.5 * p.x)), 1.0);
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
          pm[i * 4] += grow[i] * dt; pm[i * 4 + 1] += spin[i] * dt; pm[i * 4 + 3] = 1 - life[i] / maxLife[i];
          const f = life[i] / maxLife[i], kind = pm[i * 4 + 2];
          pc[i * 4 + 3] = alpha0[i] * (kind < 0.5 ? Math.min(1, f * 1.6) * Math.min(1, (1 - f) * 12 + 0.2) : kind > 2.5 ? 1 : f);
        }
        aPos.needsUpdate = aVel.needsUpdate = aCol.needsUpdate = aMisc.needsUpdate = true;
        pMat.uniforms.uSunV.value.copy(SUN_DIR).transformDirection(camera.matrixWorldInverse);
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
        fragmentShader: GLSL_OUT + "varying vec3 vU; void main(){ float a = smoothstep(1.0, 0.0, abs(vU.x)) * smoothstep(0.0, 0.25, vU.y) * smoothstep(1.0, 0.85, vU.y); gl_FragColor = vec4(sfOut(vec3(1.0, 0.84, 0.55) * a * vU.z * 3.4), 1.0); }",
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
          const w = Math.min(t.w, 0.004 + _cm.length() * 0.004), w2 = Math.min(t.w, 0.004 + camera.position.distanceTo(_h) * 0.004), fade = head - tail < 0.3 ? 0 : 1;
          tPos[o] = _s.x - _sd.x * w; tPos[o + 1] = _s.y - _sd.y * w; tPos[o + 2] = _s.z - _sd.z * w; tPos[o + 3] = _s.x + _sd.x * w; tPos[o + 4] = _s.y + _sd.y * w; tPos[o + 5] = _s.z + _sd.z * w;
          tPos[o + 6] = _h.x + _sd.x * w2; tPos[o + 7] = _h.y + _sd.y * w2; tPos[o + 8] = _h.z + _sd.z * w2; tPos[o + 9] = _h.x - _sd.x * w2; tPos[o + 10] = _h.y - _sd.y * w2; tPos[o + 11] = _h.z - _sd.z * w2;
          for (let k = 0; k < 4; k++) tUv[(i * 4 + k) * 3 + 2] = fade;
        }
        tPosA.needsUpdate = tUvA.needsUpdate = true;
      }

      /* ---- holes and scorches: darkening painted onto what is there ---- */
      const DECAL_VS = "attribute vec4 iTint; varying vec2 vUv; varying float vSeed; varying vec4 vTint; void main(){ vUv = uv; vTint = iTint; vSeed = instanceMatrix[3].x * 7.3 + instanceMatrix[3].z * 3.1; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }";
      const DECAL_FS = `
varying vec2 vUv; varying float vSeed; varying vec4 vTint;
void main(){
  vec2 p = vUv - 0.5; float a = atan(p.y, p.x), r = length(p) * 2.0;
  if (vTint.a < 0.5) {
    float rag = 0.12 * sin(a * 5.0 + vSeed) + 0.07 * sin(a * 11.0 - vSeed * 2.0);
    float hole = smoothstep(0.34, 0.2, r + rag * 0.5), soot = smoothstep(1.0, 0.25, r + rag);
    gl_FragColor = vec4(vec3(1.0 - max(hole * 0.88, soot * 0.42)), 1.0);
  } else {
    // Dye that has landed: a ragged pool, darker at its rim where it dried last, with drops flung past it.
    float rag = 0.15 * sin(a * 3.0 + vSeed) + 0.1 * sin(a * 7.0 - vSeed * 1.7) + 0.06 * sin(a * 13.0 + vSeed * 2.3);
    float body = smoothstep(0.72, 0.6, r + rag), edge = smoothstep(0.5, 0.68, r + rag) * body;
    float spoke = pow(max(0.0, sin(a * 4.0 + vSeed * 3.0)) * max(0.0, sin(a * 9.0 - vSeed)), 3.0);
    float drops = smoothstep(0.25, 0.6, spoke) * smoothstep(1.0, 0.86, r) * smoothstep(0.6, 0.75, r);
    float k = clamp(max(body * (0.72 + 0.28 * edge), drops * 0.8), 0.0, 1.0) * vTint.a;
    gl_FragColor = vec4(mix(vec3(1.0), vTint.rgb, k), 1.0);
  }
}`;
      const decalMat = () => new THREE.ShaderMaterial({ defines: DEFINES(), transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, vertexShader: DECAL_VS, fragmentShader: DECAL_FS });
      const _dm = new THREE.Matrix4(), _dq = new THREE.Quaternion(), _dz = V3(0, 0, 1), _dn = V3(), _dp = V3(), _ds = V3(), ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
      function decalMesh(n) {
        const geo = new THREE.PlaneGeometry(1, 1), tint = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); tint.setUsage(THREE.DynamicDrawUsage); geo.setAttribute("iTint", tint);
        const m = new THREE.InstancedMesh(geo, decalMat(), n); m.frustumCulled = false; m.renderOrder = 5; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m);
        for (let i = 0; i < n; i++) m.setMatrixAt(i, ZERO);
        return { m, tint, n, next: 0 };
      }
      function put(D, x, y, z, nx, ny, nz, size, rgb, strength, spin) {
        _dn.set(nx, ny, nz); _dq.setFromUnitVectors(_dz, _dn); if (spin) _dq.multiply(new THREE.Quaternion().setFromAxisAngle(_dz, spin));
        _dp.set(x + nx * 0.006, y + ny * 0.006, z + nz * 0.006); _ds.set(size, size, 1);
        D.m.setMatrixAt(D.next, _dm.compose(_dp, _dq, _ds));
        if (rgb) D.tint.setXYZW(D.next, rgb[0], rgb[1], rgb[2], strength || 1); else D.tint.setXYZW(D.next, 0, 0, 0, 0);
        D.next = (D.next + 1) % D.n; D.m.instanceMatrix.needsUpdate = true; D.tint.needsUpdate = true;
      }
      const MAXD = 84, dyn = decalMesh(MAXD);
      const decal = (x, y, z, nx, ny, nz, size) => put(dyn, x, y, z, nx, ny, nz, size, null, 0, 0);
      // What a dye does to pale stone it lands on.
      const stainOf = (d) => { const c = (MAP.DYE_RGB[d] || [0.5, 0.5, 0.5]), m = Math.max(c[0], c[1], c[2]); return [0.3 + 0.7 * c[0] / m, 0.3 + 0.7 * c[1] / m, 0.3 + 0.7 * c[2] / m]; };
      const splat = (x, y, z, nx, ny, nz, size, d, strength) => put(dyn, x, y, z, nx, ny, nz, size, stainOf(d), strength || 0.9, Math.random() * TAU);
      // The stains that have always been there: round the vats, along the carrying routes.
      { const st = decalMesh(MAP.stains.length); for (const q of MAP.stains) put(st, q.x, 0, q.z, 0, 1, 0, q.r * 2.2, stainOf(q.dye), 0.55 + 0.3 * ((q.rot * 0.37) % 1), q.rot); }

      /* ---- brass ---- */
      const MAXC = 10, cGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.019, 7); cGeo.rotateX(PI / 2);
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
      let beepAt = 0, shake = 0, flashLife = 0, smokeT = 0, glowAt = 0; const smokeAt = V3();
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
        const c = SURF_DUST[sf] || SURF_DUST[0], far = 1 + clamp(Math.hypot(x - camera.position.x, y - camera.position.y, z - camera.position.z) / 13, 0, 3.2);
        if (sf === S.metal) {
          for (let i = 0; i < 6; i++) emit(1, x, y, z, nx * 3 + rnd(3.5), ny * 3 + rnd(3.5) + 1, nz * 3 + rnd(3.5), 0.05, 0.16 + Math.random() * 0.14, 9, 5.5, 2.2, 1, { grav: 7, drag: 1 });
          emit(2, x + nx * 0.03, y + ny * 0.03, z + nz * 0.03, 0, 0, 0, 0.32, 0.06, 7, 4.5, 2, 1);
          decal(x, y, z, nx, ny, nz, 0.055);
          return;
        }
        // A burst along the wall's normal, a slower cloud that hangs, and bits that fall.
        emit(0, x + nx * 0.04, y + ny * 0.04, z + nz * 0.04, nx * 1.6 + rnd(0.3), ny * 1.6 + 0.3, nz * 1.6 + rnd(0.3), 0.1 * far, 0.42, c[0], c[1], c[2], 0.7, { grow: 1.3 * far, drag: 5 });
        emit(0, x + nx * 0.06, y + ny * 0.06, z + nz * 0.06, nx * 0.5 + rnd(0.2), ny * 0.5 + 0.25, nz * 0.5 + rnd(0.2), 0.16 * far, 0.95, c[0], c[1], c[2], 0.36, { grow: 0.55 * far, drag: 2.5 });
        if (sf !== S.cloth) {
          const n = sf === S.wood ? 5 : 4;
          for (let i = 0; i < n; i++) emit(3, x + nx * 0.02, y + ny * 0.02, z + nz * 0.02, nx * 2.2 + rnd(1.6), ny * 2.2 + rnd(1.6) + 1.2, nz * 2.2 + rnd(1.6), 0.012 + Math.random() * 0.016, 0.8, c[0] * 0.8, c[1] * 0.8, c[2] * 0.8, 1, { grav: 9.5, drag: 0.4 });
          decal(x, y, z, nx, ny, nz, (sf === S.wood ? 0.07 : 0.09 + Math.random() * 0.04) * (1 + (far - 1) * 0.35));
        }
      }
      function fleshless(s) {
        // A hit on a person: cloth dust and a couple of threads, never anything red.
        const x = s.ox + s.dx * s.t, y = s.oy + s.dy * s.t, z = s.oz + s.dz * s.t;
        const far = 1 + clamp(s.t / 13, 0, 3.2);
        emit(0, x, y, z, -s.dx * 0.8 + rnd(0.3), 0.5, -s.dz * 0.8 + rnd(0.3), 0.1 * far, 0.4, 0.9, 0.86, 0.78, 0.7, { grow: 1.2 * far, drag: 4 });
        for (let i = 0; i < 3; i++) emit(3, x, y, z, -s.dx * 1.5 + rnd(1.5), 1 + rnd(1), -s.dz * 1.5 + rnd(1.5), 0.01 + Math.random() * 0.01, 0.6, 0.7, 0.66, 0.58, 1, { grav: 9, drag: 0.5 });
      }
      const _mz = V3();
      bus.on("shot", (e, s) => {
        const mine = e.slot === camSlot && camSlot === mySlot && !(TEST && TEST.thirdPerson), c = chars[e.slot];
        // Where the bullet seems to leave from: my own weapon's muzzle, or theirs.
        if (mine) { if (vm.cur) vmToWorld(vm.guns[vm.cur].d.muzzle, _mz); else _mz.set(s.ox + s.dx * 0.6, s.oy - 0.08, s.oz + s.dz * 0.6); }
        else if (c && c.mesh.visible) _mz.copy(c.muzzle); else _mz.set(s.ox + s.dx * 0.7, s.oy - 0.1, s.oz + s.dz * 0.7);
        const ex = s.ox + s.dx * s.t, ey = s.oy + s.dy * s.t, ez = s.oz + s.dz * s.t, dx = ex - _mz.x, dy = ey - _mz.y, dz = ez - _mz.z, len = Math.hypot(dx, dy, dz);
        if (len > 2.5) { const t = tr[tNext]; tNext = (tNext + 1) % MAXT; t.on = true; t.t = mine ? 0.004 : 0; t.len = len; t.sx = _mz.x; t.sy = _mz.y; t.sz = _mz.z; t.dx = dx / len; t.dy = dy / len; t.dz = dz / len; t.w = s.w.id === "longbow" ? 0.09 : 0.06; }
        // The flash lights what is near it for an instant.
        U.uFlashPos.value.set(_mz.x, _mz.y, _mz.z, mine ? 4.5 : 5.5); flashLife = 0.06;
        if (!mine) { const big = s.w.slot === 0 ? 1 : 0.7; emit(2, _mz.x, _mz.y, _mz.z, 0, 0, 0, 0.34 * big, 0.045, 10, 6, 2.4, 1, { drag: 0 }); emit(2, _mz.x + s.dx * 0.08, _mz.y + s.dy * 0.08, _mz.z + s.dz * 0.08, 0, 0, 0, 0.16 * big, 0.045, 16, 14, 10, 1, { drag: 0 }); for (let i = 0; i < 4; i++) emit(1, _mz.x, _mz.y, _mz.z, s.dx * 9 + rnd(4), s.dy * 9 + rnd(4), s.dz * 9 + rnd(4), 0.05 * big, 0.05, 12, 7, 2.5, 1, { drag: 0, grav: 0 }); }
        // A wisp of smoke at the muzzle.
        emit(0, _mz.x + s.dx * 0.1, _mz.y + s.dy * 0.1, _mz.z + s.dz * 0.1, s.dx * 0.9 + rnd(0.15), 0.25 + s.dy * 0.9, s.dz * 0.9 + rnd(0.15), 0.05, 0.5, 0.75, 0.75, 0.75, mine ? 0.1 : 0.18, { grow: 0.5, drag: 3.5 });
        if (s.victim) fleshless(s); else if (s.wall) impact(s);
        // Brass, for my own weapon only: it is the one close enough to see.
        if (mine && vm.cur) {
          const k = cs[cNext]; cNext = (cNext + 1) % MAXC; const d = vm.guns[vm.cur].d;
          vmToWorld(d.port, k.p); const rx = Math.cos(e.yaw), rz = -Math.sin(e.yaw);
          k.v.set(rx * (2.6 + Math.random()) + e.vx - s.dx * 0.4, 1.9 + Math.random() * 0.8, rz * (2.6 + Math.random()) + e.vz - s.dz * 0.4); k.w.set(rnd(25), rnd(25), rnd(25)); k.e.set(rnd(3), rnd(3), rnd(3)); k.t = 1.6; k.floor = e.y;
        }
      });
      bus.on("step", (e, wet) => {
        if (wet) { const d = dyeAt(e.x, e.z) || [0.3, 0.38, 0.4]; for (let i = 0; i < 5; i++) emit(3, e.x + rnd(0.15), e.y + 0.28, e.z + rnd(0.15), rnd(1.4), 1.4 + Math.random() * 1.6, rnd(1.4), 0.03 + Math.random() * 0.03, 0.7, d[0], d[1], d[2], 1, { grav: 9, drag: 0.4 }); return; }
        if (e.slot !== camSlot) emit(0, e.x + rnd(0.1), e.y + 0.05, e.z + rnd(0.1), rnd(0.2), 0.25, rnd(0.2), 0.14, 0.55, 0.72, 0.66, 0.55, 0.16, { grow: 0.5, drag: 3 });
      });
      bus.on("land", (e, fall) => { const n = Math.min(5, 2 + (fall | 0)); for (let i = 0; i < n; i++) emit(0, e.x + rnd(0.2), e.y + 0.05, e.z + rnd(0.2), rnd(0.8), 0.3, rnd(0.8), 0.18, 0.6, 0.72, 0.66, 0.55, 0.2, { grow: 0.7, drag: 3 }); });
      bus.on("kill", (d) => { const v = ents[d.v]; if (v) for (let i = 0; i < 5; i++) after(0.55, () => emit(0, v.x + rnd(0.5), v.y + 0.1, v.z + rnd(0.5), rnd(0.7), 0.35, rnd(0.7), 0.25, 0.9, 0.72, 0.66, 0.55, 0.22, { grow: 0.8, drag: 2.5 })); });
      bus.on("bomb", (d) => {
        if (d.st !== "exploded") return;
        const x = d.x, y = d.y, z = d.z, dist = camera.position.distanceTo(_bp.set(x, y + 1, z));
        shake = Math.max(shake, clamp(1.8 - dist / 22, 0.25, 1.6));
        // One: a hard bright core, gone in a few frames, and light thrown on everything near.
        U.uFlashPos.value.set(x, y + 1.2, z, 70); flashLife = 0.4;
        emit(2, x, y + 1.0, z, 0, 0, 0, 7.5, 0.1, 16, 13, 9, 1, { drag: 0 });
        for (let i = 0; i < 10; i++) emit(2, x + rnd(0.9), y + 0.5 + Math.random() * 1.2, z + rnd(0.9), rnd(4), 2 + Math.random() * 4, rnd(4), 1.2 + Math.random(), 0.35 + Math.random() * 0.35, 8, 3, 0.6, 1, { grow: 3, drag: 2.4 });
        // Two: a skirt of dust along the ground, plumes of powder each in one colour, and what the blast broke.
        for (let i = 0; i < 20; i++) { const a = i / 20 * TAU + rnd(0.15), sp = 8 + Math.random() * 5; emit(0, x + Math.cos(a) * 0.6, y + 0.25, z + Math.sin(a) * 0.6, Math.cos(a) * sp, 0.6, Math.sin(a) * sp, 0.7, 1.5 + Math.random() * 0.6, 0.74, 0.68, 0.58, 0.55, { grow: 1.6, drag: 2.6 }); }
        for (let k = 0; k < 11; k++) {
          const c = DYES[k % 4], a = k / 11 * TAU + rnd(0.3), el = 0.5 + Math.random() * 0.8, sp = 9 + Math.random() * 7, dx = Math.cos(a) * Math.cos(el), dy = Math.sin(el), dz = Math.sin(a) * Math.cos(el);
          for (let j = 0; j < 4; j++) { const f = 1 - j * 0.2; emit(0, x + dx * 0.5, y + 0.6, z + dz * 0.5, dx * sp * f + rnd(0.6), dy * sp * f + rnd(0.6), dz * sp * f + rnd(0.6), 0.75 + j * 0.25, 4.0 + Math.random() * 1.6, c[0] * 1.2, c[1] * 1.2, c[2] * 1.2, 0.85, { grow: 0.95 + j * 0.12, drag: 1.7, grav: 0.7 }); }
        }
        for (let i = 0; i < 12; i++) emit(0, x + rnd(1.2), y + 0.8 + Math.random() * 1.6, z + rnd(1.2), rnd(2.5), 2 + Math.random() * 3, rnd(2.5), 1.4 + Math.random(), 3.2 + Math.random() * 1.6, 0.1, 0.09, 0.08, 0.8, { grow: 1.2, drag: 1.1, grav: -0.5 });
        for (let i = 0; i < 40; i++) emit(1, x, y + 0.5, z, rnd(16), 4 + Math.random() * 15, rnd(16), 0.09, 0.5 + Math.random() * 0.7, 10, 5, 1.6, 1, { grav: 9, drag: 0.6 });
        for (let i = 0; i < 34; i++) { const wood = i % 3; emit(3, x + rnd(0.6), y + 0.4, z + rnd(0.6), rnd(10), 4 + Math.random() * 10, rnd(10), 0.1 + Math.random() * 0.22, 2.6, wood ? 0.4 : 0.62, wood ? 0.27 : 0.36, wood ? 0.15 : 0.22, 1, { grav: 9.8, drag: 0.25, floor: y + 0.03, spin: rnd(14) }); }
        // Three: what stays. Scorch where it stood, dye thrown across the floor and up the walls, smoke until the round is over.
        decal(x, y, z, 0, 1, 0, 5.5);
        for (let i = 0; i < 12; i++) { const a = Math.random() * TAU, r2 = 1.5 + Math.random() * 6; splat(x + Math.cos(a) * r2, y, z + Math.sin(a) * r2, 0, 1, 0, 1.4 + Math.random() * 2.4, i % 3, 0.95); }
        for (let i = 0; i < 14; i++) {
          const a = i / 14 * TAU + rnd(0.2), el = 0.05 + Math.random() * 0.5, dx = Math.cos(a) * Math.cos(el), dy = Math.sin(el), dz = Math.sin(a) * Math.cos(el);
          const t = rayWorld(x, y + 0.8, z, dx, dy, dz, 16, false);
          if (t > 0.5) splat(rayHit.x, rayHit.y, rayHit.z, rayHit.nx, rayHit.ny, rayHit.nz, 1.6 + Math.random() * 2.2, i % 3, 0.95);
        }
        smokeT = 7; smokeAt.set(x, y + 0.3, z);
      });
      bus.on("dmg", (d) => { if (d.v === mySlot) shake = Math.max(shake, 0.22 + Math.min(0.4, d.d / 120)); });
      return {
        get shake() { return shake; },
        emit, decal,
        clearRound() { for (let i = 0; i < MAXP; i++) { life[i] = 0; pc[i * 4 + 3] = 0; pm[i * 4] = 0; } for (const t of tr) t.on = false; for (let i = 0; i < MAXD; i++) dyn.m.setMatrixAt(i, ZERO); dyn.m.instanceMatrix.needsUpdate = true; smokeT = 0; for (const c of cs) c.t = 0; shake = 0; },
        update(dt) {
          stepParticles(dt); stepTracers(dt); stepCasings(dt);
          shake = damp(shake, 0, 5, dt);
          if (smokeT > 0) { smokeT -= dt; if (Math.random() < dt * 9) emit(0, smokeAt.x + rnd(0.5), smokeAt.y, smokeAt.z + rnd(0.5), rnd(0.4), 1.6 + Math.random(), rnd(0.4), 0.7, 3.2, 0.12, 0.11, 0.1, 0.5 * Math.min(1, smokeT / 2), { grow: 0.9, drag: 0.5, grav: -0.3 }); }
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
              if (t >= beepAt) { beepAt = t + every; emit(2, b.x, b.y + 0.14, b.z, 0, 0, 0, 0.42, 0.12, 16, 1.4, 0.7, 1, { drag: 0 }); emit(2, b.x, b.y + 0.05, b.z, 0, 0, 0, 2.6, 0.16, 1.6, 0.14, 0.07, 1, { drag: 0 }); bus.emit("beep", b, left); }
              if (t >= glowAt) { glowAt = t + 0.2; emit(2, b.x, b.y + 0.14, b.z, 0, 0, 0, 0.16, 0.24, 5, 0.5, 0.25, 1, { drag: 0 }); }
            } else if (b.st === "dropped") { if (t >= beepAt) { beepAt = t + 1.1; emit(2, b.x, b.y + 0.14, b.z, 0, 0, 0, 0.5, 0.2, 9, 6, 1.2, 1, { drag: 0 }); } if (t >= glowAt) { glowAt = t + 0.2; emit(2, b.x, b.y + 0.14, b.z, 0, 0, 0, 0.16, 0.24, 4, 2.6, 0.5, 1, { drag: 0 }); } }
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
    // Who the bot brain drives: the bots, and in tests the player's own seat too.
    const driven = (e) => e.bot || !!(TEST && TEST.autoplay && e.slot === mySlot);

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
          if (driven(e) && isHost()) botReset(e);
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
      for (const e of ents) if (driven(e)) botBuy(e);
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
      else if (canAct() || G.phase === "freeze") {
        // A bot that trips over its own thinking starts thinking again; it must never take the match down with it.
        for (const e of ents) if (driven(e) && e.alive) { if (!e.ai) botReset(e); try { botTick(e, dt); } catch (err) { botReset(e); if (TEST) throw err; } }
      }
      else for (const e of ents) if (driven(e) && e.alive) bodyTick(e, 0, 0, 0, false, dt);      // the round is over: come to rest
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
    const aim = { assist: 0, target: null, dyaw: 0, dpitch: 0, onT: 0 }, look = { vx: 0, vy: 0 };
    // A thumb on glass is not a mouse. Near an enemy the view slows down and leans towards them a
    // little while it is being moved; with auto fire on, the weapon fires once the sights are truly on.
    function aimHelp(e, dt) {
      let best = null, bestAng = 0.105;
      const ey = eyeY(e), yaw = viewYaw(e), pit = viewPitch(e), cp = Math.cos(pit), ax = -Math.sin(yaw) * cp, ay = Math.sin(pit), az = -Math.cos(yaw) * cp;
      if (canAct()) for (const o of ents) {
        if (!o.alive || o.team === e.team) continue;
        const tx = o.x - e.x, ty = o.y + lerp(1.22, 0.9, o.crouchAmt) - ey, tz = o.z - e.z, d = Math.hypot(tx, ty, tz);
        if (d > 55 || d < 0.5) continue;
        const ang = Math.acos(clamp((tx * ax + ty * ay + tz * az) / d, -1, 1));
        if (ang < bestAng && lineClear(e.x, ey, e.z, o.x, o.y + 1.2, o.z)) { bestAng = ang; best = o; aim.dyaw = angDiff(yaw, Math.atan2(-tx, -tz)); aim.dpitch = Math.asin(ty / d) - pit; }
      }
      aim.target = best; aim.assist = damp(aim.assist, best ? clamp01(1.15 - bestAng / 0.09) : 0, 14, dt);
      if (settings.autoFire && best && !(curWeapon(e).zoom && !e.scoped)) {
        const tw = rayWorld(e.x, ey, e.z, ax || 1e-9, ay || 1e-9, az || 1e-9, 80, false), lim = tw < 0 ? 80 : tw; let hit = false;
        for (const o of ents) if (o.alive && o.team !== e.team && rayEnt(o, e.x, ey, e.z, ax, ay, az, lim)) hit = true;
        aim.onT = hit ? aim.onT + dt : 0;
      } else aim.onT = 0;
    }
    function tickMe(e, dt) {
      // Look.
      if (e.alive) aimHelp(e, dt); else { aim.assist = 0; aim.target = null; aim.onT = 0; }
      const sens = 0.0052 * settings.sens * (e.scoped ? 0.32 : 1) * (1 - aim.assist * 0.45), moving = Math.abs(input.lookX) + Math.abs(input.lookY) > 0.4 || Math.abs(input.mx) + Math.abs(input.mz) > 0.2;
      e.yaw = wrapPi(e.yaw - input.lookX * sens); e.pitch = clamp(e.pitch - input.lookY * sens, -1.5, 1.5);
      if (aim.target && moving) { e.yaw = wrapPi(e.yaw + aim.dyaw * 0.055 * aim.assist); e.pitch = clamp(e.pitch + aim.dpitch * 0.04 * aim.assist, -1.5, 1.5); }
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
      const auto = aim.onT > (w.auto ? 0.08 : 0.14);
      const wantFire = w.auto ? input.fire || auto : input.fireTap || (auto && e.fireCd <= 0);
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
        mode: "go", spot: null, plantAt: null, via: [], hear: null, hearT: 0, lookYaw: e.yaw, wait: 0, planned: false, headAim: Math.random() < 0.05 + BOT.skill * 0.2, giveUp: 0,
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
      // Whoever comes round the corner expecting trouble is quicker than whoever was waiting for it.
      const pushing = e.team === TEAM_R && b.st !== "planted", peeked = target && !pushing && target.speed > 2.5;
      const reaction = lerp(0.62, 0.2, BOT.skill) * (bestD > 30 ? 1.3 : 1) * (e.hurtT < 1 ? 0.6 : 1) * (pushing ? 0.7 : 1) * (peeked ? 1.25 : 1);
      const engaged = target && ai.seen[target.slot] >= reaction;
      if (target && ai.target !== target.slot) { ai.target = target.slot; ai.errX = (Math.random() - 0.5) * lerp(0.2, 0.06, BOT.skill); ai.errY = (Math.random() - 0.5) * lerp(0.14, 0.04, BOT.skill); ai.burst = 0; ai.rest = 0; }
      if (!target) ai.target = -1;

      /* -- what am I doing -- */
      const hasBomb = b.st === "carried" && b.c === e.slot;
      if (teamPlan.round !== G.round) { teamPlan.round = G.round; const r = SPOTS.routes; teamPlan.route[0] = r[(Math.random() * r.length) | 0]; teamPlan.route[1] = Math.random() < 0.85 ? teamPlan.route[0] : r[(Math.random() * r.length) | 0]; // One Warden anchors the yard, the other goes forward to meet them: a plant then means a retake.
        const pick = (tags) => { const l = SPOTS.hold.filter(h => tags.includes(h.tag)); return l[(Math.random() * l.length) | 0]; };
        teamPlan.holds = [pick(["site", "back", "door"]), pick(["arch", "terrace", "steps", "long"])]; }
      let wantPlant = false, wantDefuse = false;
      if (e.team === TEAM_R) {
        if (b.st === "dropped") { ai.mode = "fetch"; botGo(e, b.x, b.z, "bomb"); }
        else if (b.st === "planted") {
          if (ai.mode !== "guard") { ai.mode = "guard"; ai.spot = SPOTS.guard.slice().sort((p, q) => Math.hypot(p.x - e.x, p.z - e.z) - Math.hypot(q.x - e.x, q.z - e.z))[(Math.random() * 2) | 0]; }
          botGo(e, ai.spot.x, ai.spot.z, "guard");
        } else if (hasBomb) {
          if (!ai.plantAt) ai.plantAt = SPOTS.plant[(Math.random() * SPOTS.plant.length) | 0];       // whoever ends up with the charge needs somewhere to put it
          if (ai.mode !== "plant" && ai.mode !== "route") { const near = Math.hypot(e.x - 6, e.z + 22) < 26; ai.mode = near ? "plant" : "route"; ai.via = near ? [] : teamPlan.route[0].via.slice(); }
          if (ai.mode === "route") { if (!ai.via.length) ai.mode = "plant"; else { botGo(e, ai.via[0][0], ai.via[0][1], "via"); if (Math.hypot(e.x - ai.via[0][0], e.z - ai.via[0][1]) < 1.6) ai.via.shift(); } }
          if (ai.mode === "plant") { botGo(e, ai.plantAt.x, ai.plantAt.z, "plant"); if (Math.hypot(e.x - ai.plantAt.x, e.z - ai.plantAt.z) < 0.7 && !engaged) wantPlant = true; }
          ai.slow = ai.mode === "route" && ents.some(o => o !== e && o.alive && o.team === e.team);       // let the other Raider go first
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
        if (ai.pi < p.length) { const dx = wp.x - e.x, dz = wp.z - e.z, d = Math.hypot(dx, dz) || 1; wx = dx / d; wz = dz / d; frac = ai.slow && hasBomb ? 0.82 : 1; moveYaw = Math.atan2(-dx, -dz); }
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
        // The Kestrel is the rifle that rewards going for the head; bots that carry it try a little more often.
        const ty = (ai.headAim || (w.id === "kestrel" && (e.slot + G.round) % 3 === 0)) && dist < 28 ? eyeY(o) + 0.02 : o.y + 1.06 * k;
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
        // Whoever has the charge keeps going for the yard while a teammate can do the fighting.
        const carryOn = hasBomb && dist > 9 && !inSite(e.x, e.z) && ents.some(m => m !== e && m.alive && m.team === e.team);
        if (carryOn) { e.crouch = 0; }
        else if (dist > 7) { frac = 0; e.crouch = dist > 16 && ai.seen[o.slot] > 0.9 && w.auto ? 1 : 0; }
        else { ai.strafeT -= dt; if (ai.strafeT <= 0) { ai.strafe = Math.random() < 0.5 ? -1 : 1; ai.strafeT = 0.35 + Math.random() * 0.5; } wx = Math.cos(e.yaw) * ai.strafe; wz = -Math.sin(e.yaw) * ai.strafe; frac = 0.85; e.crouch = 0; }
        ai.giveUp = 2.5;
      } else {
        e.crouch = 0;
        const hitBy = e.hurtT < 1.5 && e.lastHitBy >= 0 ? ents[e.lastHitBy] : null;
        if (target) { const ax = target.x - e.x, az = target.z - e.z; wantYaw = Math.atan2(-ax, -az); wantPitch = Math.atan2(target.y + 1.2 - eyeY(e), Math.hypot(ax, az)); frac *= 0.5; }
        // Shot from somewhere unseen: turn to where it came from.
        else if (hitBy && hitBy.alive) { wantYaw = Math.atan2(-(hitBy.x - e.x), -(hitBy.z - e.z)); wantPitch = Math.atan2(hitBy.y + 1.2 - eyeY(e), Math.hypot(hitBy.x - e.x, hitBy.z - e.z)); }
        else if (ai.giveUp > 0 && ai.target < 0) { ai.giveUp -= dt; }
        // Gunfire close by, even on the move, gets a look.
        else if (ai.hear && ai.hear.loud >= 2 && frac > 0 && Math.hypot(ai.hear.x - e.x, ai.hear.z - e.z) < 28) { wantYaw = Math.atan2(-(ai.hear.x - e.x), -(ai.hear.z - e.z)); }
        // Pushing in: check the places somebody could be holding, nearest first, instead of staring down the path.
        else if (pushing && frac > 0) {
          ai.checkT = (ai.checkT || 0) - dt;
          if (ai.checkT <= 0) {
            ai.checkT = 0.4; ai.check = null; let bd = 30;
            for (const h of SPOTS.hold) { const d = Math.hypot(h.x - e.x, h.z - e.z); if (d > 3 && d < bd && lineClear(e.x, eyeY(e), e.z, h.x, (h.y || 0) + 1.4, h.z)) { bd = d; ai.check = h; } }
          }
          if (ai.check) { wantYaw = Math.atan2(-(ai.check.x - e.x), -(ai.check.z - e.z)); wantPitch = Math.atan2((ai.check.y || 0) + 1.3 - eyeY(e), Math.hypot(ai.check.x - e.x, ai.check.z - e.z)); }
        }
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
.sf-top{position:absolute;left:calc(var(--sl) + 124px);right:calc(var(--sr) + 8px);top:calc(var(--st) + 6px);display:flex;align-items:center;justify-content:center;gap:9px;text-shadow:0 1px 3px rgba(0,0,0,.7)}
.sf-top .sc{font-size:30px;line-height:1;min-width:20px;text-align:center}
.sf-top .sc.r{color:#f2a03d}.sf-top .sc.w{color:#6aa3f0}
.sf-top .tm{font-size:26px;line-height:1;min-width:58px;text-align:center;padding:3px 8px 1px;background:rgba(12,14,16,.55);border-bottom:2px solid rgba(244,239,228,.5)}
.sf-top .tm.hot{color:#ff5a3c;border-color:#ff5a3c}
.sf-top .pips{display:flex;gap:3px}.sf-top .pips i{width:7px;height:12px;background:currentColor;opacity:.95}.sf-top .pips i.dead{opacity:.22}
.sf-top .side{display:flex;align-items:center;gap:6px}.sf-top .side.r{color:#f2a03d}.sf-top .side.w{color:#6aa3f0}
.sf-radar{position:absolute;left:calc(var(--sl) + 10px);top:calc(var(--st) + 6px);width:108px;height:108px;border-radius:50%;overflow:hidden;background:rgba(15,17,19,.93);border:1.5px solid rgba(244,239,228,.4)}
.sf-radar svg{position:absolute;left:0;top:0;overflow:visible;transform-origin:0 0}
.sf-radar .me{position:absolute;left:50%;top:50%;width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:11px solid #f4efe4;transform:translate(-50%,-60%)}
.sf-zone{position:absolute;left:calc(var(--sl) + 10px);top:calc(var(--st) + 118px);width:108px;text-align:center;font-size:11px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;text-shadow:0 1px 2px #000,0 0 6px rgba(0,0,0,.8)}
.sf-feed{position:absolute;right:calc(var(--sr) + 8px);top:calc(var(--st) + 46px);display:flex;flex-direction:column;align-items:flex-end;gap:3px;pointer-events:none}
.sf-feed div{padding:3px 7px;background:rgba(12,14,16,.6);font-size:12px;white-space:nowrap;border-right:2px solid transparent}
.sf-feed .r{color:#f2a03d}.sf-feed .w{color:#6aa3f0}.sf-feed .me{border-right-color:#f4efe4;background:rgba(40,30,20,.78)}
.sf-feed em{font-style:normal;opacity:.85;margin:0 6px;color:#f4efe4;font-size:11px}.sf-feed em svg{vertical-align:-1px;margin-left:3px}
.sf-msg{position:absolute;left:50%;top:31%;transform:translateX(-50%);width:86%;text-align:center;pointer-events:none;text-shadow:0 2px 10px rgba(0,0,0,.85);opacity:0;transition:opacity .25s}
.sf-msg.on{opacity:1}
.sf-msg b{display:block;font-size:40px;line-height:1}
.sf-msg span{display:block;margin-top:6px;font-size:14px}
.sf-role{position:absolute;left:calc(var(--sl) + 124px);right:calc(var(--sr) + 8px);top:calc(var(--st) + 46px);padding:5px 9px;background:rgba(12,14,16,.7);font-size:12px;line-height:1.3;text-align:center;pointer-events:none;opacity:0;transition:opacity .3s}
.sf-role.on{opacity:1}
.sf-role i{font-style:normal;font-weight:700}
.sf-cross{position:absolute;left:50%;top:50%;width:0;height:0;pointer-events:none}
.sf-cross i{position:absolute;background:#f4efe4;box-shadow:0 0 0 1px rgba(0,0,0,.55)}
.sf-cross .u,.sf-cross .d{width:2px;height:8px;left:-1px}.sf-cross .l,.sf-cross .rt{width:8px;height:2px;top:-1px}
.sf-cross .u{bottom:var(--gap)}.sf-cross .d{top:var(--gap)}.sf-cross .l{right:var(--gap)}.sf-cross .rt{left:var(--gap)}
.sf-cross .c{width:2px;height:2px;left:-1px;top:-1px}
.sf-hit{position:absolute;left:50%;top:50%;width:34px;height:34px;margin:-17px 0 0 -17px;pointer-events:none;opacity:0;-webkit-mask:radial-gradient(circle,transparent 6px,#000 7px);mask:radial-gradient(circle,transparent 6px,#000 7px)}
.sf-hit:before,.sf-hit:after{content:"";position:absolute;left:15.5px;top:0;width:3px;height:34px;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.5);transform:rotate(45deg)}
.sf-hit:after{transform:rotate(-45deg)}
.sf-hit.kill:before,.sf-hit.kill:after{background:#ff5a3c}.sf-hit.head:before,.sf-hit.head:after{background:#ffd23d}.sf-hit.kill{width:42px;height:42px;margin:-21px 0 0 -21px}.sf-hit.kill:before,.sf-hit.kill:after{left:19.5px;height:42px}
.sf-hurt{position:absolute;left:50%;top:50%;width:0;height:0;pointer-events:none;opacity:0}
.sf-hurt i{position:absolute;left:-62px;top:-158px;width:124px;height:20px;background:#ff3d2e;clip-path:polygon(0 100%,50% 0,100% 100%,50% 52%);filter:drop-shadow(0 0 4px rgba(0,0,0,.6))}
.sf-vig{position:absolute;inset:0;pointer-events:none;opacity:0;background:radial-gradient(ellipse at center,rgba(255,40,20,0) 45%,rgba(255,40,20,.5) 100%)}
.sf-stat{position:absolute;right:calc(50% + 49px);bottom:calc(var(--eb) + 12px);display:flex;align-items:flex-end;gap:12px;padding:6px 9px 6px;background:rgba(12,14,16,.5);border-radius:4px;text-shadow:0 1px 3px rgba(0,0,0,.85);pointer-events:none;white-space:nowrap}
.sf-stat .hp{font-size:40px;line-height:.86}.sf-stat .hp.low{color:#ff5a3c}
.sf-stat .ar{font-size:24px;line-height:.9;opacity:.92}
.sf-stat .lab,.sf-ammo .lab{display:block;font-family:"SF Inter",sans-serif;font-size:10px;font-weight:700;letter-spacing:.12em;opacity:.85;margin-bottom:4px}
.sf-stat .bar{display:block;width:64px;height:3px;margin-top:5px;background:rgba(244,239,228,.22)}.sf-stat .bar i{display:block;height:100%;background:var(--team,#f4efe4);transform-origin:0 50%}
.sf-stat .hp.low + .bar i{background:#ff5a3c}
.sf-ammo{position:absolute;left:calc(50% + 49px);bottom:calc(var(--eb) + 12px);padding:6px 9px 6px;background:rgba(12,14,16,.5);border-radius:4px;text-align:left;text-shadow:0 1px 3px rgba(0,0,0,.85);pointer-events:auto;white-space:nowrap}
.sf-ammo .am{font-size:40px;line-height:.86}.sf-ammo .am small{font-size:18px;opacity:.72;font-family:inherit}
.sf-ammo .am.low{color:#ff5a3c}
.sf-money{position:absolute;left:calc(var(--sl) + 10px);top:calc(var(--st) + 136px);width:108px;text-align:center;font-size:22px;color:#c4ea96;text-shadow:0 1px 2px #000,0 0 8px rgba(0,0,0,.85)}
.sf-wep{position:absolute;right:calc(var(--sr) + 12px);bottom:calc(var(--eb) + 232px);text-align:right;font-size:11px;letter-spacing:.12em;text-transform:uppercase;opacity:.9;text-shadow:0 1px 3px #000;pointer-events:none}
.sf-btn{position:absolute;display:flex;align-items:center;justify-content:center;border:1.5px solid rgba(244,239,228,.7);background:rgba(14,16,18,.5);color:#f4efe4;border-radius:50%;font-size:11px;letter-spacing:.1em;pointer-events:auto}
.sf-btn.on{background:rgba(244,239,228,.3)}
.sf-btn svg{width:50%;height:50%;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
.sf-fire{right:calc(var(--sr) + 18px);bottom:calc(var(--eb) + 84px);width:86px;height:86px;border-width:2.5px;border-color:#fff;background:rgba(214,66,44,.55);font-size:15px;letter-spacing:.08em}
.sf-fire.on{background:rgba(240,96,60,.85)}
.sf-jump{right:calc(var(--sr) + 38px);bottom:calc(var(--eb) + 204px);width:52px;height:52px}
.sf-crouch{right:calc(var(--sr) + 127px);bottom:calc(var(--eb) + 88px);width:52px;height:52px}
.sf-reload{right:calc(var(--sr) + 128px);bottom:calc(var(--eb) + 150px);width:52px;height:52px}
.sf-swap{display:none}
.sf-scope{right:calc(var(--sr) + 100px);bottom:calc(var(--eb) + 208px);width:52px;height:52px}.sf-scope.on{background:rgba(244,239,228,.4)}
.sf-use{position:absolute;left:50%;bottom:calc(var(--sb) + 58px);transform:translateX(-50%);min-width:170px;padding:12px 16px 10px;text-align:center;border:2px solid #f4efe4;background:rgba(14,16,18,.6);font-size:20px;pointer-events:auto;overflow:hidden}
.sf-use i{position:absolute;left:0;bottom:0;height:4px;width:100%;background:#f4efe4;transform-origin:0 50%;transform:scaleX(var(--p))}
.sf-buybtn{position:absolute;left:calc(var(--sl) + 34px);top:calc(var(--st) + 166px);width:60px;padding:8px 0 6px;text-align:center;border:1.5px solid #c4ea96;color:#c4ea96;background:rgba(14,16,18,.72);font-size:18px;pointer-events:auto}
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
.sf-item.no small{opacity:.5}.sf-item.no .p{color:#ff7a5c}.sf-item.no b{opacity:.8}.sf-item.own{border-color:#c4ea96}.sf-item.best{grid-column:1/3;border-color:#f4efe4;background:rgba(244,239,228,.14)}
.sf-close{margin-top:9px;width:100%;padding:11px 10px 9px;border:0;background:#f4efe4;color:#16130e;font-family:"SF Bebas",sans-serif;font-size:20px;letter-spacing:.08em;pointer-events:auto}
.sf-menu{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:flex-end;padding:0 22px calc(var(--sb) + 18px);background:linear-gradient(180deg,rgba(10,10,10,0) 30%,rgba(10,10,10,.72) 78%);pointer-events:auto}
.sf-menu h1{margin:0;font-family:"SF Bebas",sans-serif;font-weight:400;font-size:min(84px,calc(var(--vh) * .19));line-height:.86;letter-spacing:.02em;text-shadow:0 3px 18px rgba(0,0,0,.6)}
.sf-menu p{margin:10px 0 18px;font-size:14px;max-width:290px;line-height:1.35;text-shadow:0 1px 6px #000}
.sf-go{padding:15px 0 12px;background:#f4efe4;color:#16130e;font-family:"SF Bebas",sans-serif;font-size:28px;letter-spacing:.1em;text-align:center}
.sf-row{display:flex;gap:8px;margin-top:8px}
.sf-row button{flex:1;padding:11px 0 9px;border:1.5px solid rgba(244,239,228,.55);background:rgba(14,16,18,.5);color:#f4efe4;font-family:"SF Bebas",sans-serif;font-size:17px;letter-spacing:.08em}
.sf-tagline{position:absolute;right:10px;bottom:calc(var(--eb) + 4px);font-size:9px;letter-spacing:.14em;opacity:.35}
.sf.land .sf-menu h1{font-size:46px}.sf.land .sf-menu h1 br{display:none}.sf.land .sf-menu p{margin:4px 0 8px;max-width:none}.sf.land .sf-tagline{display:none}.sf.land .sf-go{padding:9px 0 7px;font-size:22px}
.sf-end{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:calc(var(--st) + 10px) 18px calc(var(--sb) + 10px);background:rgba(10,11,12,.86);pointer-events:auto}
.sf-end h2{margin:0 0 4px;font-family:"SF Bebas",sans-serif;font-weight:400;font-size:52px;line-height:.9}
.sf-end .why{font-size:14px;margin-bottom:14px;opacity:.85}
.sf-team{margin-bottom:10px;border-left:3px solid currentColor;padding-left:10px}
.sf-team h4{margin:0 0 4px;font-family:"SF Bebas",sans-serif;font-weight:400;font-size:20px;letter-spacing:.06em;display:flex;justify-content:space-between}
.sf-team .pl{display:flex;justify-content:space-between;font-size:13px;color:#f4efe4;padding:3px 0}
.sf-team .pl i{font-style:normal;opacity:.6;font-size:11px;margin-left:6px}
.sf-team .pl.you{font-weight:700}.sf-team .hd{display:flex;justify-content:space-between;font-size:10px;letter-spacing:.14em;opacity:.6;color:#f4efe4;padding-bottom:2px}
.sf-board{margin:6px 0 12px;font-size:12px;opacity:.9}
.sf-board div{display:flex;justify-content:space-between;padding:2px 0}
.sf-spec{position:absolute;left:50%;bottom:calc(var(--sb) + 70px);transform:translateX(-50%);padding:6px 12px;background:rgba(12,14,16,.65);font-size:12px;letter-spacing:.08em;pointer-events:none;white-space:nowrap}
.sf-scopev{position:absolute;inset:0;pointer-events:none;background:radial-gradient(circle closest-side at center,rgba(0,0,0,0) 0,rgba(0,0,0,0) 100%,rgba(0,0,0,.35) 104%,#000 109%)}
.sf-scopev:before,.sf-scopev:after{content:"";position:absolute;background:rgba(10,10,10,.9)}
.sf-scopev:before{left:50%;top:0;width:1.5px;height:100%;margin-left:-.75px}.sf-scopev:after{top:50%;left:0;height:1.5px;width:100%;margin-top:-.75px}
.sf-hint{position:absolute;left:50%;top:60%;transform:translateX(-50%);padding:7px 12px;background:rgba(12,14,16,.78);border-left:3px solid #f4efe4;font-size:13px;pointer-events:none;white-space:nowrap;opacity:0;transition:opacity .3s}
.sf-hint.on{opacity:1}
.sf-set .sf-item{display:flex;justify-content:space-between;align-items:center}
.sf-way{position:absolute;left:0;top:0;pointer-events:none;white-space:nowrap;color:#fff;will-change:transform;transition:opacity .15s}
.sf-way i{display:block;width:11px;height:11px;margin:0 auto 4px;border:2px solid #fff;background:rgba(12,14,16,.75);box-shadow:0 0 0 1px rgba(0,0,0,.6);transform:rotate(45deg)}.sf-way.edge i{width:0;height:0;border:7px solid transparent;border-bottom:12px solid #fff;border-top:0;background:none;box-shadow:none;transform:rotate(var(--a))}
.sf-way span{display:block;font-size:11px;font-weight:700;letter-spacing:.06em;padding:2px 6px 1px;background:rgba(12,14,16,.72);border-radius:3px}
.sf-way.dim{opacity:.55}.sf-way.faint{opacity:.3}
.sf-stickhint{position:absolute;left:calc(var(--sl) + 16%);bottom:calc(var(--eb) + 150px);width:96px;height:96px;margin-left:-48px;border-radius:50%;border:1.5px dashed rgba(244,239,228,.45);pointer-events:none;transition:opacity .4s}
.sf-stickhint:after{content:"";position:absolute;left:50%;top:50%;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;background:rgba(244,239,228,.22)}
.sf-side{display:block;font-family:"SF Inter",sans-serif;font-size:10px;font-weight:700;letter-spacing:.14em;color:var(--team,#f4efe4);margin-bottom:3px}
.sf-hud.buying .sf-cross,.sf-hud.buying .sf-stat,.sf-hud.buying .sf-ammo,.sf-hud.buying .sf-way,.sf-hud.buying .sf-money,.sf-hud.buying .sf-buybtn,.sf-hud.buying .sf-hint,.sf-hud.buying .sf-tag,.sf-hud.buying .sf-stickhint{display:none}
.sf-hud.scoped .sf-radar,.sf-hud.scoped .sf-zone,.sf-hud.scoped .sf-money,.sf-hud.scoped .sf-buybtn,.sf-hud.scoped .sf-role{display:none}
.sf-board b{font-size:15px;letter-spacing:.08em;display:block;margin-bottom:3px;opacity:.75}
.sf-board .me{color:#fff;font-weight:700}
`;
    const ICON = {
      jump: '<svg viewBox="0 0 24 24"><path d="M5 21h14M12 16V3M6.5 8.5L12 3l5.5 5.5"/></svg>',
      crouch: '<svg viewBox="0 0 24 24"><path d="M5 21h14M12 3v13M6.5 10.5L12 16l5.5-5.5"/></svg>',
      reload: '<svg viewBox="0 0 24 24"><path d="M19 12a7 7 0 1 1-2.2-5.1M19 4v4h-4"/></svg>',
      swap: '<svg viewBox="0 0 24 24"><path d="M4 8h14l-3-3M20 16H6l3 3"/></svg>',
      scope: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/></svg>',
    };
    const ui = ctx.createRoot({ layer: "overlay", touchAction: "none" });
    ui.className = "sf";
    ui.innerHTML = `<style>${HUD_CSS}</style>
<div data-hud class="sf-hud" hidden>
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
  <div class="sf-way" data-way hidden><i></i><span></span></div>
  <div class="sf-stat" data-stat><div class="col" data-arcol hidden><span class="lab">VEST</span><span class="ar n" data-ar>0</span></div><div class="col"><span class="sf-side" data-side>RAIDER</span><span class="hp n" data-hp>100</span><span class="bar"><i data-hpbar></i></span></div></div>
  <div class="sf-ammo" data-ammo data-b="swap"><span class="lab"><span data-wname>SIDEARM</span> <span data-swapi hidden>&#8644;</span></span><span class="am n" data-am>13<small> / 39</small></span></div>
  <div class="sf-spec" data-spec hidden></div>
  <div data-pad>
    <div class="sf-stickhint" data-stickhint></div>
    <div class="sf-stick" data-stick hidden><i></i></div>
    <div class="sf-btn sf-fire n" data-b="fire">FIRE</div>
    <div class="sf-btn sf-jump" data-b="jump">${ICON.jump}</div>
    <div class="sf-btn sf-crouch" data-b="crouch">${ICON.crouch}</div>
    <div class="sf-btn sf-reload" data-b="reload">${ICON.reload}</div>
    <div class="sf-btn sf-scope" data-b="scope" hidden>${ICON.scope}</div>
    <div class="sf-use n" data-b="use" hidden><span data-uset>HOLD TO PLANT</span><i></i></div>
    <div class="sf-buybtn n" data-b="buy" hidden>BUY</div>
  </div>
  <div class="sf-panel" data-buy hidden></div>
</div>
<div class="sf-end" data-end hidden></div>
<div class="sf-menu" data-menu>
  <h1>SHORT<br> FUSE</h1>
  <p>Two against two. Raiders plant the charge at the dye yard. Wardens stop them, or cut it in time.</p>
  <div class="sf-go" data-b="play">PLAY</div>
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
      together: $('[data-b="together"]'), stat: $("[data-stat]"), ammo: $("[data-ammo]"), hpbar: $("[data-hpbar]"), way: $("[data-way]"), arcol: $("[data-arcol]"), side: $("[data-side]"), swapi: $("[data-swapi]"), stickhint: $("[data-stickhint]"),
    };
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

    // Safe areas into CSS variables (with the fallbacks an older app needs).
    function layoutUi() {
      const a = ctx.contentSafeArea ?? ctx.safeArea ?? { top: 0, right: 0, bottom: 120, left: 0 };
      const s = ctx.safeArea ?? a;
      ui.style.setProperty("--st", a.top + "px"); ui.style.setProperty("--sb", a.bottom + "px"); ui.style.setProperty("--vh", Math.max(1, ctx.height) + "px"); ui.classList.toggle("land", ctx.width > ctx.height);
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
    let msgT = 0, hintT = 0, roleT = 0, hitT = 0, hurtT = 0, hurtYaw = 0, stickUse = 0;
    function banner(title, sub, sec) { el.msg.firstElementChild.textContent = title; el.msg.lastElementChild.textContent = sub || ""; el.msg.classList.add("on"); msgT = sec || 2.6; }
    function hint(text, sec) { el.hint.textContent = text; el.hint.classList.add("on"); hintT = sec || 3.5; }
    function feed(html, mine) { const d = document.createElement("div"); d.innerHTML = html; if (mine) d.className = "me"; el.feed.appendChild(d); while (el.feed.children.length > 3) el.feed.firstElementChild.remove(); d._t = 5.5; el.role.classList.remove("on"); roleT = 0; }
    const HS_ICON = '<svg viewBox="0 0 10 10" width="10" height="10"><circle cx="5" cy="5" r="3.1" fill="none" stroke="#ffd9a0" stroke-width="1.2"/><path d="M5 0v3M5 7v3M0 5h3M7 5h3" stroke="#ffd9a0" stroke-width="1.2"/></svg>';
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
      el.buy.hidden = !view2.buy; el.pad.hidden = view2.buy; el.hud.classList.toggle("buying", view2.buy);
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
      h += `</div><button class="sf-close" data-b="closebuy" data-ready>READY</button>`;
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
      let h = `<h2 style="color:${TEAM_HEX[winTeam]}">${myPair < 0 ? TEAM_NAME[winTeam].toUpperCase() + " WIN" : won ? "VICTORY" : "DEFEAT"}</h2><div class="why">${TEAM_NAME[winTeam]} take the match ${Math.max(o.sc[0], o.sc[1])} to ${Math.min(o.sc[0], o.sc[1])}.</div>`;
      for (const pair of [o.pair, 1 - o.pair]) {
        const team = teamOfPair(pair);
        h += `<div class="sf-team" style="color:${TEAM_HEX[team]}"><h4><span>${TEAM_NAME[team].toUpperCase()}</span><span>${o.sc[pair]} ROUNDS</span></h4><div class="hd"><span>PLAYER</span><span>KILLS / DEATHS</span></div>`;
        for (const e of ents) if (e.pair === pair) h += `<div class="pl${e.slot === mySlot ? " you" : ""}"><span>${esc(e.name)}${e.slot === mySlot && e.name !== "You" ? "<i>YOU</i>" : ""}${e.bot ? "<i>BOT</i>" : ""}</span><span>${e.k} / ${e.d}</span></div>`;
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
      if (!ptr.told) { ptr.told = true; try { ctx.platform.interact(); } catch (e) { /* older hosts */ } }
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
    const WHY = (d) => d.why === "elim" ? "All " + TEAM_NAME[1 - d.win] + " down" : d.why === "time" ? "Time ran out" : d.why === "boom" ? "The charge went off" : "The charge was cut";
    bus.on("round", () => {
      el.feed.innerHTML = ""; el.end.hidden = true;
      const e = meEnt();
      banner("ROUND " + G.round, G.round === RULES.swapAfter + 1 ? "Sides swapped" : G.round === RULES.swapAfter * 2 + 1 ? "Decider" : "", 2.2);
      if (e) {
        el.role.innerHTML = e.team === TEAM_R
          ? `<i style="color:${TEAM_HEX[0]}">You are a Raider.</i> ${G.bomb.c === e.slot ? "You carry the charge: plant it in the yard." : "Get the charge to the yard."}`
          : `<i style="color:${TEAM_HEX[1]}">You are a Warden.</i> Hold the yard. Cut the charge if they plant it.`;
        el.role.classList.add("on"); roleT = 5;
        if (view2.screen === "play" && e.money >= 650) openBuy(true);
      }
    });
    bus.on("live", () => { openBuy(false); });
    bus.on("kill", (d) => {
      const v = ents[d.v], k = d.by >= 0 ? ents[d.by] : null;
      feed((k ? nameHtml(k) : "The charge") + `<em>${d.w >= 0 ? WEAPONS[WEAPON_IDS[d.w]].name : "blast"}${d.hs ? HS_ICON : ""}</em>` + nameHtml(v), d.by === mySlot || d.v === mySlot);
      if (d.by === mySlot) { el.hit.className = "sf-hit kill"; hitT = 0.5; haptic("medium"); }
      if (d.v === mySlot) { openBuy(false); haptic("heavy"); }
    });
    // The weapon is felt as well as heard: single shots and the first round of a burst, never every round of a spray.
    bus.on("shot", (e, sh) => { if (e.slot === mySlot && (!sh.w.auto || e.shotIdx <= 1)) haptic(sh.w.id === "longbow" || sh.w.id === "hammer" ? "medium" : "light"); });
    bus.on("hitmark", (e, v, zone) => { if (e.slot === mySlot) { el.hit.className = zone === ZONE_HEAD ? "sf-hit head" : "sf-hit"; hitT = 0.26; haptic("light"); } });
    bus.on("dmg", (d) => {
      if (d.v !== mySlot) return;
      hurtT = 1.2; const a = d.by >= 0 ? ents[d.by] : null, m = meEnt();
      hurtYaw = a && m ? Math.atan2(-(a.x - m.x), -(a.z - m.z)) : 1e9;
      haptic("medium");
    });
    bus.on("bomb", (d, was) => {
      if (d.st === "planted") { banner("CHARGE PLANTED", ents[mySlot >= 0 ? mySlot : 0].team === TEAM_W ? "Get to the yard and cut it" : "Keep them off it", 2.6); haptic("medium"); }
      else if (d.st === "exploded") haptic("heavy");
      else if (d.st === "defused") haptic("success");
      else if (d.st === "dropped" && was === "carried") hint("The charge is on the ground", 3);
      else if (d.st === "carried" && d.c === mySlot && was !== "none") hint("You have the charge", 2.5);
    });
    bus.on("end", (d) => {
      openBuy(false);
      const mine = mySlot >= 0 && ents[mySlot].team === d.win;
      banner(TEAM_NAME[d.win].toUpperCase() + " WIN", WHY(d) + (d.mvp >= 0 ? " · MVP " + ents[d.mvp].name : ""), 4);
      hintT = 0; el.hint.classList.remove("on"); roleT = 0; el.role.classList.remove("on");
      el.msg.firstElementChild.style.color = TEAM_HEX[d.win];
      haptic(mine ? "success" : "warning");
    });
    bus.on("over", () => { renderEnd(); showScreen("end"); el.hud.hidden = true; bus.emit("matchover"); });
    // The board under the result: the three best match scores, and where this player stands.
    function renderBoard(rows, mine, err) {
      const box = el.end.querySelector("[data-board]"); if (!box) return;
      if (err) { box.innerHTML = ""; return; }
      let h = "<b class=\"n\">BEST MATCH SCORES</b>";
      (rows || []).slice(0, 3).forEach((r, i) => { h += `<div class="${r.isViewer ? "me" : ""}"><span>${i + 1}. ${esc(r.name || r.username || "Player")}</span><span>${r.value}</span></div>`; });
      if (mine && mine.rank > 3) h += `<div class="me"><span>${mine.rank}. You</span><span>${mine.value}</span></div>`;
      box.innerHTML = rows && rows.length ? h : "";
    }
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
        hurtT -= dt; el.vig.style.opacity = clamp01(hurtT / 0.9) * 0.5;
        if (hurtYaw < 1e8 && me) { el.hurt.style.opacity = clamp01(hurtT / 0.9); el.hurt.style.transform = `rotate(${(-angDiff(me.yaw, hurtYaw) / DEG).toFixed(1)}deg)`; }
      } else if (last.hurtOn !== 0) { last.hurtOn = 0; el.vig.style.opacity = 0; el.hurt.style.opacity = 0; }
      if (hurtT > 0) last.hurtOn = 1;
      const alive = !!e && e.alive;
      if (last.alive !== alive) { last.alive = alive; el.cross.hidden = !alive; el.stat.hidden = !alive; el.ammo.hidden = !alive; }
      // Which side am I on: the colour under the health number and the word above it say so all round long.
      const myTeam = me ? me.team : e ? e.team : 0;
      if (last.team !== myTeam) { last.team = myTeam; ui.style.setProperty("--team", TEAM_HEX[myTeam]); el.side.textContent = TEAM_ONE[myTeam].toUpperCase(); }
      // The move thumb's place is drawn until it has been used for a while.
      if (ptr.stick >= 0 && !(settings.seenHints & 16)) { stickUse += dt; if (stickUse > 4) { settings.seenHints |= 16; saveSettings(); } }
      const showStick = !(settings.seenHints & 16) && ptr.stick < 0 && !!me && me.alive && canAct();
      if (last.stickH !== showStick) { last.stickH = showStick; el.stickhint.style.opacity = showStick ? "1" : "0"; }
      if (view2.buy && G.phase === "freeze") { const txt = "READY · 0:" + String(Math.ceil(Math.max(0, G.phaseEnd - t))).padStart(2, "0"); if (last.rdy !== txt) { last.rdy = txt; const b = el.buy.querySelector("[data-ready]"); if (b) b.textContent = txt; } }
      el.pad.style.visibility = me && me.alive && !view2.buy ? "visible" : "hidden";
      if (e && alive) {
        const w = curWeapon(e), a = e.ammo[e.cur] || [0, 0];
        if (last.hpv !== e.hp) { last.hpv = e.hp; el.hpbar.style.transform = "scaleX(" + clamp01(e.hp / 100).toFixed(2) + ")"; }
        setText(el.hp, "hp", e.hp); if (last.low !== (e.hp <= 30)) { last.low = e.hp <= 30; el.hp.classList.toggle("low", last.low); }
        const amLow = a[0] <= w.mag * 0.25; if (last.amLow !== amLow) { last.amLow = amLow; el.am.classList.toggle("low", amLow); }
        setText(el.ar, "ar", e.armor + (e.helmet ? "+" : "")); if (last.arOn !== (e.armor > 0)) { last.arOn = e.armor > 0; el.arcol.hidden = !last.arOn; }
        const two = !!e.prim; if (last.two !== two) { last.two = two; el.swapi.hidden = !two; }
        const am = a[0] + " / " + a[1]; if (last.am !== am) { last.am = am; el.am.innerHTML = a[0] + "<small> / " + a[1] + "</small>"; }
        setText(el.wname, "wn", e.reloadT > 0 ? "RELOADING" : w.name.toUpperCase());
        const gap = e.scoped ? 0 : 4 + inaccuracy(e) * DEG / (camera.fov * DEG) * view.h * 1.0;
        const g2 = Math.round(gap); if (last.gap !== g2) { last.gap = g2; el.cross.style.setProperty("--gap", g2 + "px"); }
        const sc = !!e.scoped; if (last.sc !== sc) { last.sc = sc; el.scopev.hidden = !sc; el.cross.style.visibility = sc || (w.zoom && !sc) ? "hidden" : "visible"; el.hud.classList.toggle("scoped", sc); el.scope.classList.toggle("on", sc); }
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
      // Where to go: the yard, or the charge once it is out of somebody's hands.
      let wx = 0, wy = 0, wz = 0, wl = "", dim = false;
      if (me && me.alive && e === me && canAct()) {
        const b = G.bomb, st = MAP.site, cx = (st.x0 + st.x1) / 2, cz = (st.z0 + st.z1) / 2;
        if (b.st === "planted") { wx = b.x; wy = b.y + 0.4; wz = b.z; wl = me.team === TEAM_W ? "CUT IT" : "GUARD IT"; }
        else if (b.st === "dropped" && me.team === TEAM_R) { wx = b.x; wy = b.y + 0.4; wz = b.z; wl = "THE CHARGE"; }
        else if (b.st === "carried" && b.c === me.slot && !inSite(me.x, me.z)) { wx = cx; wy = 1.2; wz = cz; wl = "PLANT HERE"; }
        else if (b.st === "carried" && me.team === TEAM_W && t - G.liveAt < 14) { wx = cx; wy = 1.2; wz = cz; wl = "HOLD THE YARD"; dim = true; }
      }
      if (wl) {
        // On screen it floats above the place; off screen it becomes an arrow at the edge with the distance.
        // Either way all of it stays inside the screen, clear of the corners the thumbs and the radar use.
        _v.set(wx, wy, wz).project(camera);
        const behind = _v.z > 1; let px = (_v.x * 0.5 + 0.5) * view.w, py = (0.5 - _v.y * 0.5) * view.h - 34;
        if (behind) { px = view.w - px; py = view.h * 0.5 + (view.h * 0.5 - py); }
        const x0 = 70, x1 = view.w - 70, y0 = parseFloat(ui.style.getPropertyValue("--st")) + 190, y1 = view.h * 0.6;
        const edge = behind || px < x0 || px > x1 || py < y0 || py > y1;
        const cx = clamp(px, x0, x1), cy = behind ? y1 : clamp(py, y0, y1);
        const dist = Math.round(Math.hypot(wx - me.x, wz - me.z));
        el.way.style.transform = `translate(${cx.toFixed(1)}px,${cy.toFixed(1)}px) translate(-50%,-50%)`;
        const txt = edge ? dist + " m" : wl + " " + dist + " m"; if (last.wayT !== txt) { last.wayT = txt; el.way.lastElementChild.textContent = txt; }
        if (last.wayE !== edge) { last.wayE = edge; el.way.classList.toggle("edge", edge); }
        if (edge) { const a2 = Math.round(Math.atan2(px - cx, -(py - cy) + (behind ? 1e3 : 0)) / DEG / 5) * 5; if (last.wayA !== a2) { last.wayA = a2; el.way.style.setProperty("--a", a2 + "deg"); } }
        const faint = !edge && Math.abs(cx - view.w / 2) < 60 && Math.abs(cy - view.h / 2) < 60;
        if (last.wayDim !== dim || last.wayF !== faint) { last.wayDim = dim; last.wayF = faint; el.way.classList.toggle("dim", dim); el.way.classList.toggle("faint", faint); }
      }
      if (last.wayOn !== !!wl) { last.wayOn = !!wl; el.way.hidden = !wl; }
      // First steps, said once each.
      if (me && me.alive && e === me) {
        const seen = settings.seenHints, tell = (bit, text, sec) => { settings.seenHints |= bit; saveSettings(); hint(text, sec); };
        if (G.phase === "live" && !(seen & 1) && t - G.liveAt > 0.4) tell(1, "Left thumb moves · right thumb looks", 5);
        else if (aim.target && !(seen & 2) && (seen & 1) && hintT <= 0) tell(2, settings.autoFire ? "Hold your sights on them: it fires itself" : "Hold FIRE, and drag it to aim", 4.5);
        else if (G.phase === "freeze" && G.round >= 2 && !(seen & 4) && me.money >= 2700 && hintT <= 0) tell(4, "BUY, then QUICK BUY: a rifle and armour", 5);
        else if (G.phase === "live" && G.round >= 2 && !(seen & 8) && t - G.liveAt > 3 && hintT <= 0) tell(8, "Stand still or crouch to shoot straight", 4.5);
      }
      // A name over my teammate.
      let tagOn = false;
      if (me && e === me) for (const o of ents) {
        if (o === me || o.team !== me.team || !o.alive) continue;
        _v.set(o.x, o.y + lerp(1.95, 1.5, o.crouchAmt), o.z).project(camera);
        if (_v.z < 1 && Math.abs(_v.x) < 1.05 && Math.abs(_v.y) < 1.05) {
          tagOn = true;
          el.tag.style.transform = `translate(${((_v.x * 0.5 + 0.5) * view.w).toFixed(1)}px,${((0.5 - _v.y * 0.5) * view.h).toFixed(1)}px)`;
          const seen = lineClear(camera.position.x, camera.position.y, camera.position.z, o.x, o.y + 1.5, o.z);
          const txt = seen ? o.name + (o.bot ? " · BOT" : "") : Math.round(Math.hypot(o.x - me.x, o.z - me.z)) + " m"; if (last.tagT !== txt) { last.tagT = txt; el.tag.firstElementChild.textContent = txt; el.tag.style.color = TEAM_HEX[o.team]; el.tag.style.opacity = seen ? "1" : ".55"; }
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
      try { lobbyKit = lobby.kit({ accent: "#f4efe4", onAccent: "#16130e", surface: "#14161a", onSurface: "#f4efe4", muted: "#9a927f", font: "'SF Inter', system-ui", radius: 4, edge: "hard", backdrop: "dim" }); } catch (e) { lobbyKit = null; }
      const refresh = () => { el.together.hidden = !lobbyKit || lobby.state === "off"; };
      if (typeof lobby.on === "function") lobby.on("state", (s) => { refresh(); if ((lobby.state === "joining" || lobby.state === "seated") && !playing) startFromMenu(); });
      refresh();
      // Opened already in a room (an invite, a chat): skip the title.
      if (lobby.state === "joining" || lobby.state === "seated") startFromMenu();
    }
    bus.on("netmode", () => { if (net.live && !playing) startFromMenu(); });
    let scoreTrack = null, matchNo = 0;
    bus.on("matchover", () => {
      const me = meEnt(); if (!me) return;
      const won = !!G.over && G.over.pair === me.pair, pts = me.k * 100 + G.score[me.pair] * 150 + (won ? 500 : 0), my = ++matchNo;
      try {
        scoreTrack = scoreTrack || ctx.game.score(); scoreTrack.set(pts);
        // Every finished match counts, won or lost; the board keeps each player's best.
        Promise.resolve(scoreTrack.submit("match", { label: pts + " pts" })).catch(() => null)
          .then(() => ctx.memory.record("match").leaderboard({ scope: "global", period: "all_time", limit: 3 }))
          .then((lb) => { if (disposed || my !== matchNo || !lb) return; const vr = lb.viewerRank; renderBoard((lb.rows || []).map(r => ({ name: r.displayName || r.username || r.name, value: r.value, isViewer: !!r.isViewer })), vr ? { rank: vr.rank, value: vr.value } : null); })
          .catch(() => { if (!disposed && my === matchNo) renderBoard(null, null, true); });
        ctx.platform.complete({ score: pts });
        if (ctx.pulse && won) ctx.pulse.complete({ score: pts, text: "Won a match of Short Fuse" });
      } catch (e) { /* a host without scores: the match still ends properly */ }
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
        if (me && !(TEST && TEST.autoplay)) tickMe(me, dt);
        if (isHost()) hostTick(dt);
        for (const e of ents) if (!e.alive) e.dieT += dt;
      }
      netTick(dt);
    }
    // Hold the frame rate: if frames run long for a while, draw fewer pixels (and, at the limit, drop the
    // costlier effects); when there has been room for a good while, give some back, but never back to a
    // size that has just proved too much.
    const gov = { acc: 0, n: 0, cool: 4, cap: 1, capT: 0 };
    function govern(dtMs) {
      if (TEST || !playing) return;
      gov.acc += dtMs; gov.n++; gov.cool -= dtMs / 1000; gov.capT -= dtMs / 1000;
      if (gov.n < 50) return;
      const avg = gov.acc / gov.n; gov.acc = 0; gov.n = 0;
      if (gov.cool > 0) return;
      let sc = view.scale;
      if (avg > 23.5) {
        if (sc > 0.62) { gov.cap = sc * 0.97; gov.capT = 90; sc = Math.max(0.6, sc * (avg > 34 ? 0.78 : 0.88)); }
        else if (quality.tier > 0) { setTier(quality.tier - 1); sc = 0.8; gov.cap = 0.85; gov.capT = 1e9; }
      } else if (avg < 17.6 && sc < Math.min(1, gov.capT > 0 ? gov.cap : 1)) sc = Math.min(1, gov.capT > 0 ? gov.cap : 1, sc * 1.07);
      if (sc !== view.scale) { gov.cool = sc < view.scale ? 2.5 : 8; view.scale = sc; resize(); }
    }
    function update(dtMs) {
      if (disposed) return;
      govern(dtMs);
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
        // The title: a slow walk up Long under the drying cloth, eyes a little raised.
        menuT += dt;
        const k = 0.5 - 0.5 * Math.cos(menuT * 0.07);
        camera.position.set(21.3 + Math.sin(menuT * 0.19) * 0.5, 1.75 + Math.sin(menuT * 0.31) * 0.05, lerp(14.5, 6.5, k));
        camera.up.set(0, 1, 0); camera.lookAt(21.1 + Math.sin(menuT * 0.13) * 0.8, 3.0, -14);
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
      U.uTime.value = simTime % 3600;
      // The eye adapts: step into the Store and it opens up, step out and it stops down.
      probeAt(camera.position.x, camera.position.y, camera.position.z, _pl);
      const lumHere = _pl[0] * 0.25 + _pl[1] * 0.6 + _pl[2] * 0.15;
      const wantExp = TEST && TEST.exposure ? TEST.exposure : 0.275 + 0.78 * (1 - sstep(0.05, 0.5, lumHere));
      U.uExposure.value = damp(U.uExposure.value, wantExp, TEST && TEST.fastEye ? 40 : 1.6, dt);
      if (TEST) { if (TEST.clean !== ui.hidden) ui.hidden = !!TEST.clean; if (TEST.noRender) return; }
      updateCapsules();
      vmCam.aspect = camera.aspect; vmCam.fov = TEST && TEST.vmFov ? TEST.vmFov : view.portrait ? 62 : 50; vmCam.updateProjectionMatrix(); U.uVmProj.value.copy(vmCam.projectionMatrix);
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
      TEST.api = { THREE, G, ents, chars, vm, sound, fx, GLX, input, net, MAP, U, quality, post, world, textures, nav, settings, camera, renderer, scene, bus, RULES, WEAPONS, view, view2,
        get mySlot() { return mySlot; }, get camSlot() { return camSlot; }, get simTime() { return simTime; }, get playing() { return playing; },
        startFromMenu, startLocalMatch, hostNewMatch, hostEndRound, hostDamage, hostRequest, floorAt, blockedAt, rayWorld, lineClear, now, openBuy, request, fireShot, botReset, placeAt, SPOTS, teamPlan, BOT, reducers, packMatch, hostEmit };
    }
    // Compile every material that can appear, hidden things included, before the first frame is shown:
    // the first shot, the first enemy and the first explosion must not cost a stutter.
    (function warmUp() {
      const hidden = [];
      scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
      try { renderer.setRenderTarget(post.target); renderer.render(scene, camera); } catch (e) { /* the real frame will compile what it needs */ }
      renderer.setRenderTarget(null);
      for (const o of hidden) o.visible = false;
    })();
    render(0);
    ctx.markVisualReady("title scene drawn");
    ctx.platform.ready();
    if (ctx.game && ctx.game.loop) ctx.game.loop({ update, render, resetOnResume: true, maxDeltaMs: 100 });
    else ctx.onFrame((dt) => { update(dt); render(0); });
  },
};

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
      prop("tower", 31, 0, -37, 0, { h: 24 }); prop("dome", -33, 12.8, -21, 0, { r: 2.6 }); prop("dome", 36, 14, -38, 0, { r: 3.0 });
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
    const BAKE = { hash: "68530b121fc0a7e5", lm: { size: 512, scale: 2, lum: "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", chroma: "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" }, probes: { scale: 2.5, data: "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" } };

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
  // A band of pale dust haze sits on the horizon and thins quickly with height.
  float haze = exp(-max(d.y, 0.0) * 7.0);
  vec3 c = d.y >= 0.0 ? skyColor(d) * 2.3 + vec3(0.62, 0.6, 0.55) * haze * 0.85 : mix(uHorizon * 2.3 + vec3(0.53, 0.51, 0.47), vec3(0.5, 0.44, 0.34), min(1.0, -d.y * 6.0));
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
          pose: { pos: [0.062, -0.135, -0.52], rot: [0.03, 0.075, 0.03] }, grip: [-0.008, 0.012, 1.36], support: ["support"], magAt: [0, -0.125, 0.036] };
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
        const armR = armFor(d.right, two ? [0.42, -0.78, 0.46] : [0.36, -0.62, 0.7], false), armL = armFor(d.left, two ? [-0.5, -0.74, 0.45] : [-0.5, -0.66, 0.56], true);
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
.sf-menu h1{margin:0;font-family:"SF Bebas",sans-serif;font-weight:400;font-size:min(84px,calc(var(--vh) * .19));line-height:.86;letter-spacing:.02em;text-shadow:0 3px 18px rgba(0,0,0,.6)}
.sf-menu p{margin:10px 0 18px;font-size:14px;max-width:290px;line-height:1.35;text-shadow:0 1px 6px #000}
.sf-go{padding:15px 0 12px;border:2px solid #f4efe4;background:#f2a03d;color:#16110a;font-family:"SF Bebas",sans-serif;font-size:26px;letter-spacing:.08em;text-align:center}
.sf-row{display:flex;gap:8px;margin-top:8px}
.sf-row button{flex:1;padding:11px 0 9px;border:1.5px solid rgba(244,239,228,.55);background:rgba(14,16,18,.5);color:#f4efe4;font-family:"SF Bebas",sans-serif;font-size:17px;letter-spacing:.08em}
.sf-tagline{font-size:10px;letter-spacing:.2em;opacity:.55;margin-top:10px;text-align:center}
.sf.land .sf-menu h1{font-size:46px}.sf.land .sf-menu h1 br{display:none}.sf.land .sf-menu p{margin:4px 0 8px;max-width:none}.sf.land .sf-tagline{display:none}.sf.land .sf-go{padding:9px 0 7px;font-size:22px}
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
.sf-way{position:absolute;left:0;top:0;pointer-events:none;white-space:nowrap;text-align:center;color:#ffd23d;text-shadow:0 1px 3px #000;will-change:transform}
.sf-way i{display:block;width:12px;height:12px;margin:0 auto 3px;border:2px solid currentColor;background:rgba(20,16,8,.55);transform:rotate(45deg)}
.sf-way span{display:block;font-size:10px;font-weight:700;letter-spacing:.1em;transform:translateX(-50%);margin-left:50%;width:max-content}
.sf-way.dim{opacity:.5}
.sf-board b{font-size:15px;letter-spacing:.08em;display:block;margin-bottom:3px;opacity:.75}
.sf-board .me{color:#f2a03d;font-weight:700}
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
  <div class="sf-way" data-way hidden><i></i><span></span></div>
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
  <h1>SHORT<br> FUSE</h1>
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
      together: $('[data-b="together"]'), stat: $("[data-stat]"), ammo: $("[data-ammo]"), hpbar: $("[data-hpbar]"), way: $("[data-way]"),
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
    // The weapon is felt as well as heard: single shots and the first round of a burst, never every round of a spray.
    bus.on("shot", (e, sh) => { if (e.slot === mySlot && (!sh.w.auto || e.shotIdx <= 1)) haptic(sh.w.id === "longbow" || sh.w.id === "hammer" ? "medium" : "light"); });
    bus.on("hitmark", (e) => { if (e.slot === mySlot) { el.hit.className = "sf-hit"; hitT = 0.22; haptic("light"); } });
    bus.on("dmg", (d) => {
      if (d.v !== mySlot) return;
      hurtT = 0.9; const a = d.by >= 0 ? ents[d.by] : null, m = meEnt();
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
      banner(TEAM_NAME[d.win].toUpperCase() + " WIN", WHY[d.why] + (d.mvp >= 0 ? " · best: " + ents[d.mvp].name : ""), 4);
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
        _v.set(wx, wy, wz).project(camera);
        let sx = _v.x, sy = _v.y; const behind = _v.z > 1;
        if (behind) { sx = -sx; sy = -sy; }
        const edge = behind || Math.abs(sx) > 0.86 || Math.abs(sy) > 0.8;
        if (edge) { const k = Math.max(Math.abs(sx) / 0.86, Math.abs(sy) / 0.8, 1e-3); sx /= k; sy /= k; if (behind && Math.abs(sy) < 0.5) sy = -0.62; }
        const dist = Math.round(Math.hypot(wx - me.x, wz - me.z));
        el.way.style.transform = `translate(${((sx * 0.5 + 0.5) * view.w).toFixed(1)}px,${((0.5 - sy * 0.5) * view.h).toFixed(1)}px) translate(-50%,-50%)`;
        const txt = wl + " " + dist + " m"; if (last.wayT !== txt) { last.wayT = txt; el.way.lastElementChild.textContent = txt; }
        if (last.wayDim !== dim) { last.wayDim = dim; el.way.classList.toggle("dim", dim); }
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
      const wantExp = TEST && TEST.exposure ? TEST.exposure : 0.3 + 0.6 * (1 - sstep(0.08, 0.5, lumHere));
      U.uExposure.value = damp(U.uExposure.value, wantExp, TEST && TEST.fastEye ? 40 : 1.6, dt);
      if (TEST) { if (TEST.clean !== ui.hidden) ui.hidden = !!TEST.clean; if (TEST.noRender) return; }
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

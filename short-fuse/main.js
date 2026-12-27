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
        const b = { mat, a: [x0, y0, z0], b: [x1, y1, z1], col: o.col || [1, 1, 1], aux: o.aux || [0, 0], faces: o.faces === undefined ? 63 : o.faces, lm: o.lm !== false, clip: o.clip !== false, cut: o.cut !== false, showTop: !!o.showTop, gy: !!o.gy };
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
            if (rects.length) faces.push({ mat: b.mat, f, plane, rects, col: b.col, aux: b.aux, lm: b.lm, gy: b.gy });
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
              // (gy: an upright timber, whose grain runs up it, not along the wall.)
              if (fc.gy && F.ax !== 1) m.uv.push(p[1], F.ax === 0 ? p[2] : p[0]); else m.uv.push(F.ax === 1 ? p[0] : (F.ax === 0 ? p[2] : p[0]), F.ax === 1 ? p[2] : p[1]);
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
      let crateN = 0;
      const crate = (x, z, s, h, y, tint) => {
        const k = ++crateN, t = tint || [[1, 1, 1], [0.86, 0.9, 0.82], [1.12, 1.0, 0.86], [0.8, 0.78, 0.76]][k % 4], hh = h || s, y0 = y || 0;
        box("wood", x - s / 2, y0, z - s / 2, x + s / 2, y0 + hh, z + s / 2, { surf: "wood", showTop: true, col: t, thin: true, gy: k % 2 === 1 });
        // Some carry a canvas sheet, pulled over the top and down one side.
        if (k % 3 === 0) { const c = [0.95, 0.9, 0.78], O = { col: c, collide: false, lm: false, clip: false, cut: false }; box("plaster", x - s / 2 - 0.03, y0 + hh, z - s / 2 - 0.03, x + s / 2 + 0.03, y0 + hh + 0.025, z + s / 2 + 0.03, O); box("plaster", x - s / 2 - 0.035, y0 + hh * 0.45, z - s / 2 - 0.03, x - s / 2, y0 + hh + 0.025, z + s / 2 + 0.03, O); }
      };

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
      for (const px of [1.2, 5.8, 10.6]) box("wood", px - 0.09, 0, -24.6, px + 0.09, 2.7, -24.42, { surf: "wood", thin: true, col: [0.75, 0.65, 0.55], gy: true });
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
          R: [{ x: -3, z: 23.5, yaw: -0.75 }, { x: 0.5, z: 24.2, yaw: -0.46 }, { x: -6, z: 22.6, yaw: -0.96 }, { x: 3.5, z: 23, yaw: -0.19 }],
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
    const BAKE = { hash: "0a6f38b1ee931967", lm: { size: 512, scale: 2, lum: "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", chroma: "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" }, probes: { scale: 2.5, data: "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" } };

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
  float d = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)), grout = smoothstep(0.028, 0.012, d), rnd = h21(id + 2.0);
  float n = fbm(uv + rnd, 8.0, 4), wear = fbm(uv + 4.4, 3.0, 3), fine = fbm(uv + 7.7, 48.0, 2);
  float h = (1.0 - grout) * 0.5 + (n - 0.5) * 0.1 + rnd * 0.06 + smoothstep(0.0, 0.12, d) * 0.08 + (fine - 0.5) * 0.03;
  vec3 terra = mix(vec3(0.46, 0.22, 0.13), vec3(0.6, 0.32, 0.18), rnd) * (0.84 + 0.32 * n);
  vec3 dusty = mix(terra, vec3(0.6, 0.5, 0.4), wear * 0.4);
  alb = mix(dusty, vec3(0.4, 0.33, 0.26), grout);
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
  // Runs of stain: only where water has reason to come down (here and there, not at even spacing), each its own length.
  float along = dot(vWorld.xz, vec2(T.x, T.z)), where = smoothstep(0.52, 0.74, noise2(vec2(along * 0.55, 3.7)));
  float streak = noise2(vec2(along * 2.4, vWorld.y * 0.22)) * noise2(vec2(along * 9.0, vWorld.y * 0.5));
  float reach = smoothstep(0.0, 1.6, vWorld.y - vAux.y - 0.6 - 3.2 * noise2(vec2(along * 1.3, 9.1)));
  albedo *= 1.0 - 0.34 * smoothstep(0.3, 0.58, streak) * where * reach;
#endif
  vec3 mask3 = texture2D(uSunMask, vUv2).rgb; float mask = max(mask3.r, max(mask3.g, mask3.b));
  vec3 ind = max(texture2D(uLightMap, vUv2).rgb * uLmScale, vec3(0.05, 0.046, 0.042));      // nowhere is quite black: eyes adjust, and a phone in daylight needs it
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
  vec3 ind = max(probeLight(vWorld, N) * uLit, vec3(0.06, 0.056, 0.052));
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
float h3(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1.0, 0.0, 0.0)), f.x), mix(h3(i + vec3(0.0, 1.0, 0.0)), h3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y), mix(mix(h3(i + vec3(0.0, 0.0, 1.0)), h3(i + vec3(1.0, 0.0, 1.0)), f.x), mix(h3(i + vec3(0.0, 1.0, 1.0)), h3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z); }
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
  // High cloud: thin torn layers lying along the horizon. (Noise on the direction itself, so nothing converges into streaks.)
  if (d.y > 0.03) {
    vec3 q = d * vec3(2.4, 6.0, 2.4) + vec3(uTime * 0.003, 0.0, 0.0);
    q += (vec3(n3(q * 0.9 + 3.1), 0.0, n3(q * 0.9 - 7.7)) - 0.5) * 1.5;
    float a1 = n3(q), a2 = n3(q * 2.7 + 5.0), a3 = n3(q * 6.3 - 2.0);
    float wisp = smoothstep(0.53, 0.8, a1 * 0.6 + a2 * 0.3 + a3 * 0.1) * smoothstep(0.03, 0.2, d.y);
    c = mix(c, vec3(2.6, 2.56, 2.48) * (0.9 + 0.3 * pow(s, 3.0)), wisp * 0.34);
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
        const on = (G.started || (!playing && i !== 1)) && (e.alive || e.dieT < 3.2);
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
          paint.at(0, 0, 0).color(0.36, 0.3, 0.22).tube(pts, 0.02, 5);
          const slot = L / p.n;
          for (let i = 0; i < p.n; i++) {
            if (r() < 0.14) continue;                                     // a gap where a length was taken down
            const wide = r() < 0.18, w2 = wide ? Math.min(1.9, slot * 0.92) : Math.min(0.95, slot * (0.42 + r() * 0.2)), cx = p.x + slot * (i + 0.5) + (r() - 0.5) * slot * 0.2, len = wide ? 1.5 + r() * 0.7 : 1.7 + r() * 1.8;
            // Mostly the four dyes of the yard; now and then one of the rarer ones.
            const d = p.blue ? BLUES[r.int(BLUES.length)] : DYES[r() < 0.86 ? r.int(4) : 4 + r.int(3)], zo = (r() - 0.5) * 0.06;
            cloth.at(0, 0, 0).color(d[0] * (0.9 + r() * 0.2), d[1] * (0.9 + r() * 0.2), d[2] * (0.9 + r() * 0.2));
            // Over the rope and down the far side for a hand's width; then each length hangs its own way.
            const bow = 0.012 + r() * 0.05, tw = (r() - 0.5) * 0.3, wr = 2.5 + r() * 4, flap = 0.1 + r() * 0.12, sgn = r() < 0.5 ? -1 : 1;
            cloth.sheet(6, 11, (u, v0) => {
              const v = v0 * 1.1 - 0.1, x = cx - w2 / 2 + w2 * u * (1 - 0.04 * Math.sin(Math.max(0, v) * PI));
              if (v < 0) { const k = -v / 0.1; return [x, yAt(x) + 0.022 * Math.cos(k * PI / 2) - flap * Math.max(0, k - 0.35) / 0.65, p.z + zo - sgn * (0.022 * Math.sin(Math.min(1, k / 0.35) * PI / 2) + 0.008), 0]; }
              return [x, yAt(x) + 0.022 - len * v - Math.sin(u * PI) * 0.05 * v + Math.sin(u * PI * 3 + i) * 0.015 * v, p.z + zo + sgn * 0.022 + Math.sin(u * wr + i * 2) * (0.012 + bow * v) + (u - 0.5) * tw * v, v * v];
            }, w2, len);
          }
        } else if (p.type === "skeins") {
          // A pole out from the wall, hung with hanks of dyed wool.
          const sgn = p.side === "e" ? 1 : -1, len = 1.5;
          wood.at(0, 0, 0).color(0.66, 0.56, 0.46); pole(wood, [p.x, p.y, p.z], [p.x + sgn * len, p.y + 0.12, p.z], 0.026); pole(wood, [p.x, p.y - 0.55, p.z], [p.x + sgn * len * 0.6, p.y + 0.05, p.z], 0.018);
          for (let i = 0; i < p.n; i++) {
            const o = 0.22 + (len - 0.3) * i / (p.n - 1), d = DYES[r() < 0.8 ? r.int(4) : 4 + r.int(3)], ln = 0.62 + r() * 0.3, k = 0.85 + r() * 0.3;
            // Hanks of wool: soft, matte, a waist where the tie is, and they stir a little.
            cloth.at(p.x + sgn * o, p.y + 0.09 * (o / len) - ln, p.z + (r() - 0.5) * 0.05, r() * TAU, (r() - 0.5) * 0.12, (r() - 0.5) * 0.12, [k, 1, k]).color(d[0] * (0.85 + r() * 0.3), d[1] * (0.85 + r() * 0.3), d[2] * (0.85 + r() * 0.3)).wind(0.12);
            cloth.lathe([[0.02, 0], [0.075, 0.05], [0.092, 0.2], [0.086, ln * 0.5], [0.07, ln * 0.74], [0.036, ln * 0.82], [0.05, ln * 0.9], [0.02, ln]], 9); cloth.wind(0);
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

    // The title is a staged moment: a Raider crouched at a corner of Long, two Wardens coming down it under the cloth.
    function stageTitle() {
      const set = (e, x, z, yaw, team, gun, crouch) => { e.x = e.px = x; e.z = e.pz = z; e.y = e.py = 0; e.yaw = yaw; e.pitch = 0.02; e.alive = true; e.crouchAmt = crouch; e.cur = gun; e.team = team; e.reloadT = 0; e.planting = -1; e.defusing = -1; e.dieT = 0; e.ground = true; e.recY = 0; };
      set(ents[0], 22.75, 5.9, 0.14, TEAM_R, "kestrel", 1);
      set(ents[2], 20.3, -9.5, PI - 0.08, TEAM_W, "halberd", 0);
      set(ents[3], 23.3, -13, PI + 0.18, TEAM_W, "halberd", 1);
    }
    function updateChars(alpha, dt) {
      const stage = !G.started && !playing;
      if (stage) stageTitle();
      for (const e of ents) {
        const c = chars[e.slot];
        const tp = TEST && TEST.thirdPerson;
        const show = stage ? e.slot !== 1 : G.started && (e.alive ? (e.slot !== camSlot || tp || !playing) : e.dieT < 3.2);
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
    let fogLit = 1;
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
        // The title: a few slow steps up Long behind a Raider at the corner, Wardens ahead under the drying cloth.
        menuT += dt;
        const k = 0.5 - 0.5 * Math.cos(menuT * 0.09);
        camera.position.set(21.75 + Math.sin(menuT * 0.19) * 0.25, 1.5 + Math.sin(menuT * 0.31) * 0.03, lerp(9.6, 8.2, k));
        camera.up.set(0, 1, 0); camera.lookAt(21.6 + Math.sin(menuT * 0.13) * 0.3, 2.25, -12);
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
      const wantExp = TEST && TEST.exposure ? TEST.exposure : 0.275 + 0.44 * (1 - sstep(0.04, 0.42, lumHere));
      U.uExposure.value = damp(U.uExposure.value, wantExp, TEST && TEST.fastEye ? 40 : 1.6, dt);
      // Haze is sunlit dust: under a roof there is no light in it to see.
      fogLit = damp(fogLit, 0.08 + 0.92 * sstep(0.06, 0.42, lumHere), TEST && TEST.fastEye ? 40 : 2.5, dt);
      U.uFogColor.value.set(1.45, 1.5, 1.5).multiplyScalar(fogLit);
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

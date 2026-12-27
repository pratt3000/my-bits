// Plethora Bit · docs and draft upload: https://agent.plethora.studio/v1/agent/start.md
// Short Fuse: a 2v2 bomb-defusal shooter. Raiders plant the charge at the dye yard, Wardens
// stop them. Up to four people in a room; bots fill the empty seats and it plays alone.
// Generated from short-fuse/dev/src in the my-bits repository; edit those and rebuild.
window.plethoraBit = {
  meta: { title: "Short Fuse", runtime: "plethora-bit@2" },

  async init(ctx) {
    "use strict";
    const BUILD_TAG = "sf-b2";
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
    const BAKE = { hash: "5db7db6e65369914", lm: { size: 512, scale: 2, lum: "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", chroma: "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" }, probes: { scale: 2.5, data: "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" } };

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
  // Nine taps on a rotated grid: a wall's shadow falls across hanging cloth as a soft edge, not as steps.
  float s = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 o = vec2(float(x) * 0.92 - float(y) * 0.38, float(y) * 0.92 + float(x) * 0.38) * uDepthTexel * 1.6; s += step(z, unpackDepth(texture2D(uDepthMap, uv + o))); }
  return s / 9.0;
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
        // (Nobody sees their own body from inside it: not alive, and not in the moment after they fall.)
        const show = stage ? e.slot !== 1 : G.started && (e.alive ? (e.slot !== camSlot || tp || !playing) : e.dieT < 3.2 && (e.slot !== camSlot || tp));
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

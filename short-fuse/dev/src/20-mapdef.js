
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
        const b = { mat, a: [x0, y0, z0], b: [x1, y1, z1], col: o.col || [1, 1, 1], aux: o.aux || [0, 0], faces: o.faces === undefined ? 63 : o.faces, lm: o.lm !== false, clip: o.clip !== false, cut: o.cut !== false, showTop: !!o.showTop, gy: !!o.gy, colTop: o.colTop || null };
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

      const lids = [];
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
            if (f === 2 && plane >= 6 - EPS && !b.showTop) { lids.push([b.a[0], b.a[2], b.b[0], b.b[2], plane]); continue; }   // roofs nobody can see (the renderer still closes them with something dark)
            let rects = [[b.a[F.ua], b.a[F.va], b.b[F.ua], b.b[F.va]]];
            if (around) for (const j of around) {
              if (j === bi) continue; const c = boxes[j]; if (!c.cut) continue;
              // c hides the part of this face it overlaps if it occupies the space just outside the plane.
              const covers = F.s > 0 ? (c.a[F.ax] <= plane + EPS && c.b[F.ax] > plane + EPS) : (c.b[F.ax] >= plane - EPS && c.a[F.ax] < plane - EPS);
              if (!covers) continue;
              rects = subtract(rects, [c.a[F.ua], c.a[F.va], c.b[F.ua], c.b[F.va]]);
              if (!rects.length) break;
            }
            if (rects.length) faces.push({ mat: b.mat, f, plane, rects, col: f === 2 && b.colTop ? b.colTop : b.col, aux: b.aux, lm: b.lm, gy: b.gy });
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
        return { geo, tris, verts, lids, lm: { size: LM, density: D, charts: charts.length, fill: used / (LM * LM) } };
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
      // A flight of steps. Treads are worn paler than the risers, and each has a nosing that stands a little proud,
      // so a step reads as a step: a light edge, and a dark line under it. (The step runs across its longer side.)
      const stairs = (mat, n, rise, fn, o) => {
        const riser = [SAND[0] * 0.8, SAND[1] * 0.8, SAND[2] * 0.8], tread = [SAND[0] * 1.08, SAND[1] * 1.08, SAND[2] * 1.08], nose = [SAND[0] * 1.16, SAND[1] * 1.15, SAND[2] * 1.12];
        let prev = null;
        for (let i = 0; i < n; i++) {
          const r = fn(i), y = (i + 1) * rise;
          box(mat, r[0], 0, r[1], r[2], y, r[3], Object.assign({ surf: "stone", col: riser, colTop: tread, showTop: true }, o || {}));
          // The open edge of this tread is the side its lower neighbour lies on.
          if (prev || i === 0) {
            const q = prev || fn(1), cx = (r[0] + r[2]) / 2, cz = (r[1] + r[3]) / 2, qx = (q[0] + q[2]) / 2, qz = (q[1] + q[3]) / 2;
            let dx = prev ? qx - cx : cx - qx, dz = prev ? qz - cz : cz - qz; const along = Math.abs(dx) > Math.abs(dz);
            const e = 0.022, d = 0.05, t = 0.035;
            if (along) { const x = dx > 0 ? r[2] : r[0], s2 = dx > 0 ? 1 : -1; box(mat, x - s2 * d, y - t, r[1], x + s2 * e, y + 0.004, r[3], T({ col: nose })); }
            else { const z = dz > 0 ? r[3] : r[1], s2 = dz > 0 ? 1 : -1; box(mat, r[0], y - t, z - s2 * d, r[2], y + 0.004, z + s2 * e, T({ col: nose })); }
          }
          prev = r;
        }
      };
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
        sun: [0.409, 0.669, 0.617], sunE: [3.2, 2.98, 2.6], zenith: [0.115, 0.18, 0.32], horizon: [0.37, 0.42, 0.49], glow: [0.5, 0.42, 0.3], ground: [0.27, 0.23, 0.18], skyK: 0.48,
      };
      // The same scattering sky the shaders draw (GLSL skyColor in 32-materials.js), scaled to light the bake:
      // what the eye is shown is brighter than what the shade was balanced for.
      function skyRadiance(dx, dy, dz, out) {
        const L = LIGHT, BR = [5.8, 13.5, 33.1], MIE = [45, 42.75, 38.7], AMB = [0.176, 0.352, 0.792], DUST = [1.7, 1.62, 1.42];
        if (dy < 0) { skyRadiance(dx, 0, dz, out); const k = Math.min(1, -dy * 6); for (let i = 0; i < 3; i++) out[i] = out[i] * (1 - k) * 0.8 + L.ground[i] * k; return out; }
        const mu = dx * L.sun[0] + dy * L.sun[1] + dz * L.sun[2], am = 1 / (dy + 0.08), tM = 0.045 * am;
        const pR = 0.0597 * (1 + mu * mu), pM = 0.02866 / Math.pow(1.64 - 1.6 * mu, 1.5), dust = 1 - Math.exp(-0.04 / (dy + 0.04));
        for (let i = 0; i < 3; i++) {
          const tR = BR[i] * 0.0084 * am, k = (BR[i] * 8.4 * pR + MIE[i] * pM) / (BR[i] * 8.4 + 45);
          out[i] = (24 * k * (1 - Math.exp(-(tR + tM))) + AMB[i] * (1 - Math.exp(-tR * 1.8)) + DUST[i] * dust) * L.skyK;
        }
        // The sun's own aureole is left to the sun: a bake sample that lands on it would be a firefly.
        const cap = 2.2 * L.skyK; for (let i = 0; i < 3; i++) out[i] = Math.min(out[i], cap * (i === 2 ? 1.4 : 1));
        // Shade under a clear sky is blue, but a camera balanced for the sun shows it less blue than a meter would.
        const lum = out[0] * 0.3 + out[1] * 0.5 + out[2] * 0.2; for (let i = 0; i < 3; i++) out[i] = lum + (out[i] - lum) * 0.5;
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

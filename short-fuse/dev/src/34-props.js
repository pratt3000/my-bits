
    /* ================================================================ *
     * PROPS
     * Everything the map places that is not architecture: awnings, cloth on lines and
     * racks, the pigment store's goods, barrels, sacks, pots, a cart, a stall, palms.
     * All of it is modelled here in code and merged into a handful of meshes.
     * ================================================================ */
    // A small mesh builder: transform, colour, then boxes, tubes, lathes and bent sheets.
    // Things held a hand's length from the eye are built rounder than things across the street.
    let GB_FINE = false;
    function GB() {
      const fine = GB_FINE;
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
          if (fine) seg = Math.max(seg || 8, 12);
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
        rod(x, y, z0, z1, r, seg) { const n2 = Math.max(seg || 10, fine ? (r >= 0.012 ? 20 : r >= 0.007 ? 14 : 0) : 0), pr = Array.from({ length: n2 }, (_, i) => [x + Math.cos(i / n2 * TAU) * r, y + Math.sin(i / n2 * TAU) * r]); return g.loft([[z0, pr], [z1, pr]], true); },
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
          geo.setAttribute("aAo", new THREE.BufferAttribute(new Float32Array(pos.length / 3).fill(1), 1));         // open, until a bake says otherwise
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
      const size = { position: 3, normal: 3, uv: 2, aCol: 3, aWind: 1, aMat: 4, aAo: 1 }, names = Object.keys(size);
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
            // (dusty greens, the young fronds paler, the old ones dark; the dead ones the brown of straw)
            const tint = tier === 2 ? [0.95, 0.62, 0.32] : tier === 0 ? [0.66 + r() * 0.16, 0.84, 0.5] : [0.5 + r() * 0.16, 0.68, 0.44];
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
      const add = (g, mat, name, o) => { if (!g.count()) return null; const mesh = new THREE.Mesh(g.build(), mat); mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.layers.enable(1); applyAo("prop." + name, mesh.geometry); scene.add(mesh); world.props[name] = mesh; if (o && o.veil) world.veils.push(mesh); else world.casters.push(mesh); return mesh; };
      add(wood, dynMaterial({ map: textures.wood.a, nmap: textures.wood.n, tile: 1.6, vcol: true, rough: 0.8, ao: true }), "wood");
      add(paint, dynMaterial({ vcol: true, rough: 0.62, ao: true }), "paint");
      add(metal, dynMaterial({ map: textures.metal.a, nmap: textures.metal.n, tile: 2, vcol: true, rough: 0.42, metal: 0.55, ao: true }), "metal");
      add(burlap, dynMaterial({ map: textures.burlap.a, nmap: textures.burlap.n, tile: 3, vcol: true, rough: 0.95, ao: true }), "burlap");
      add(cloth, dynMaterial({ map: textures.cloth.a, tile: 2.2, vcol: true, rough: 0.9, wind: true, double: true, thin: true }), "cloth", { veil: true });
      add(leaf, dynMaterial({ map: textures.leaf.a, vcol: true, rough: 0.6, wind: true, double: true, alphaTest: true, thin: true }), "leaf");
    }

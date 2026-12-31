
    /* ================================================================ *
     * SCULPTED MODELS
     * The weapons, the hands and the people are sculpted offline (dev/tools/sculpt) and arrive
     * as welded points and triangles, with a material for each triangle and baked occlusion for
     * each point. A model stored as its right half is mirrored and welded here. Normals are
     * made here too: each corner takes the area-weighted normal of the faces round its point
     * that lie within a crease angle of its own face, so a wide flat face stays flat right up
     * to a bevel and the narrow bevel carries the whole turn.
     * ================================================================ */
    // Smooth, rounded parts (wood, hands, cloth) also carry the sculpt's own normal at each point; a corner uses it
    // wherever it agrees with the corner's face to within 60 degrees, which is everywhere but on a real edge.
    // m: { n, pos: Float32Array (mm), idx: Uint32Array, runs: [[material, triangles]...], ao: Uint8Array, half, nrm: Float32Array (3 a point, 0 = none)?, skin }
    // -> { position, normal, aAo, aMat, index, src, flip } with positions in metres; src[i] = the stored point a vertex
    //    came from, flip[i] = 1 where it belongs to the mirrored copy.
    function sculptArrays(m, creaseDeg) {
      let P = m.pos, I = m.idx, nv = m.n, nt = I.length / 3, from = null, TN = m.nrm || null; const nv0 = nv;
      let tm = new Uint8Array(nt); { let o = 0; for (const r of m.runs) { tm.fill(r[0], o, o + r[1]); o += r[1]; } }
      if (m.half) {                                  // mirror in x = 0; points on the plane are shared
        const mir = new Uint32Array(nv); let c = nv;
        for (let v = 0; v < nv; v++) mir[v] = P[v * 3] === 0 ? v : c++;
        const P2 = new Float32Array(c * 3), I2 = new Uint32Array(nt * 6), tm2 = new Uint8Array(nt * 2), T2 = TN ? new Float32Array(c * 3) : null; from = new Uint32Array(c);
        P2.set(P.subarray(0, nv * 3)); I2.set(I); tm2.set(tm); tm2.set(tm, nt); if (TN) T2.set(TN.subarray(0, nv * 3));
        for (let v = 0; v < nv; v++) { from[v] = v; const w = mir[v]; if (w !== v) { P2[w * 3] = -P[v * 3]; P2[w * 3 + 1] = P[v * 3 + 1]; P2[w * 3 + 2] = P[v * 3 + 2]; from[w] = v; if (TN) { T2[w * 3] = -TN[v * 3]; T2[w * 3 + 1] = TN[v * 3 + 1]; T2[w * 3 + 2] = TN[v * 3 + 2]; } } }
        TN = T2;
        for (let t = 0; t < nt; t++) { I2[(nt + t) * 3] = mir[I[t * 3]]; I2[(nt + t) * 3 + 1] = mir[I[t * 3 + 2]]; I2[(nt + t) * 3 + 2] = mir[I[t * 3 + 1]]; }
        P = P2; I = I2; tm = tm2; nv = c; nt *= 2;
      }
      // face normals, whole (area-weighted) and unit
      const FN = new Float32Array(nt * 3), UN = new Float32Array(nt * 3);
      for (let t = 0; t < nt; t++) {
        const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
        FN[t * 3] = x; FN[t * 3 + 1] = y; FN[t * 3 + 2] = z; UN[t * 3] = x / l; UN[t * 3 + 1] = y / l; UN[t * 3 + 2] = z / l;
      }
      // the faces round each point
      const start = new Uint32Array(nv + 1); for (let i = 0; i < I.length; i++) start[I[i] + 1]++;
      for (let v = 0; v < nv; v++) start[v + 1] += start[v];
      const fill = start.slice(0, nv), adj = new Uint32Array(I.length); for (let i = 0; i < I.length; i++) adj[fill[I[i]]++] = (i / 3) | 0;
      const cosC = Math.cos((creaseDeg || 48) * Math.PI / 180);
      // one output vertex per distinct (point, normal, material)
      const head = new Int32Array(nv).fill(-1), next = [], sig = [], oP = [], oN = [], oA = [], oM = [], oS = [], oF = [], out = new Uint32Array(I.length);
      for (let t = 0; t < nt; t++) for (let c = 0; c < 3; c++) {
        const v = I[t * 3 + c], ux = UN[t * 3], uy = UN[t * 3 + 1], uz = UN[t * 3 + 2]; let x = 0, y = 0, z = 0;
        if (TN && TN[v * 3] * ux + TN[v * 3 + 1] * uy + TN[v * 3 + 2] * uz > 0.5) { x = TN[v * 3]; y = TN[v * 3 + 1]; z = TN[v * 3 + 2]; }
        else for (let k = start[v]; k < start[v + 1]; k++) { const f = adj[k] * 3; if (UN[f] * ux + UN[f + 1] * uy + UN[f + 2] * uz >= cosC) { x += FN[f]; y += FN[f + 1]; z += FN[f + 2]; } }
        const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
        const s = (((x * 60 + 64) | 0) << 14 | ((y * 60 + 64) | 0) << 7 | ((z * 60 + 64) | 0)) * 32 + tm[t];
        let j = head[v]; while (j >= 0 && sig[j] !== s) j = next[j];
        if (j < 0) { j = sig.length; sig.push(s); next.push(head[v]); head[v] = j; oP.push(P[v * 3] * 0.001, P[v * 3 + 1] * 0.001, P[v * 3 + 2] * 0.001); oN.push(x, y, z); const sv = from ? from[v] : v; oA.push(m.ao ? m.ao[sv] / 255 : 1); oM.push(tm[t]); oS.push(sv); oF.push(v >= nv0 ? 1 : 0); }
        out[t * 3 + c] = j;
      }
      return { position: new Float32Array(oP), normal: new Float32Array(oN), aAo: new Float32Array(oA), aMat: new Float32Array(oM), index: out, src: new Uint32Array(oS), flip: oF, count: sig.length };
    }

    // The packed models (27-meshdata.js), unpacked once: name -> { n, pos (mm), idx, runs, ao, skin, half }.
    const sculptRaw = {}, sculptGeos = {};
    function loadSculpts() {
      if (typeof SF_MESH === "undefined" || sculptRaw.$) return;
      sculptRaw.$ = true;
      const bin = atob(SF_MESH.b64), src = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) src[i] = bin.charCodeAt(i);
      const D = inflateRaw(src, SF_MESH.len); let o = 0;
      const take = (n) => { const a = D.subarray(o, o + n); o += n; return a; };
      for (const name in SF_MESH.m) {
        const M = SF_MESH.m[name], n = M[0], nt = M[1], pos = new Float32Array(n * 3), ao = new Uint8Array(n), idx = new Uint32Array(nt * 3);
        for (let c = 0; c < 3; c++) { const l = take(n), h = take(n); let prev = 0; for (let i = 0; i < n; i++) { const z = l[i] | h[i] << 8; prev = (prev + ((z & 1) ? -((z + 1) >> 1) : z >> 1)) & 65535; pos[i * 3 + c] = M[2 + c] + prev * SF_MESH.q; } }
        { const a = take(n); let prev = 0; for (let i = 0; i < n; i++) { prev = (prev + a[i]) & 255; ao[i] = Math.min(255, prev * 8 + 4); } }
        let nrm = null;
        if (M[5] & 2) {                    // two bytes a point, the sphere folded onto a square; 255,255 = none here
          nrm = new Float32Array(n * 3); const u = take(n), w = take(n);
          for (let i = 0; i < n; i++) { if (u[i] === 255) continue; let x = u[i] / 127 - 1, y = w[i] / 127 - 1; const z = 1 - Math.abs(x) - Math.abs(y); if (z < 0) { const ax = (1 - Math.abs(y)) * (x < 0 ? -1 : 1); y = (1 - Math.abs(x)) * (y < 0 ? -1 : 1); x = ax; } const l = Math.hypot(x, y, z); nrm[i * 3] = x / l; nrm[i * 3 + 1] = y / l; nrm[i * 3 + 2] = z / l; }
        }
        let skin = null;
        if (M[5] & 1) { skin = new Uint8Array(n * 3); const b0 = take(n), b1 = take(n), w = take(n); let prev = 0; for (let i = 0; i < n; i++) { prev = (prev + w[i]) & 255; skin[i * 3] = b0[i]; skin[i * 3 + 1] = b1[i]; skin[i * 3 + 2] = prev; } }
        {
          // A triangle is one byte: which of the last 15 open edges it sits on and which point completes it
          // (0-14: the next new point; 16 + 15k + j: recent point j, or j = 14: read "how far back" from the
          // second stream; 15: no shared edge, read all three).
          const codes = take(nt), ex = take(M[6]), EF = [], VF = []; let next = 0, xp = 0;
          const rv = () => { let v = 0, sh = 0, b; do { b = ex[xp++]; v |= (b & 127) << sh; sh += 7; } while (b > 127); return v; };
          const pe = (a, b) => { EF.unshift(a * 65536 + b); if (EF.length > 15) EF.pop(); }, pv = (v) => { VF.unshift(v); if (VF.length > 14) VF.pop(); };
          for (let t = 0; t < nt; t++) {
            const code = codes[t]; let a, b, c;
            if (code === 15) { const q = [0, 0, 0]; for (let k = 0; k < 3; k++) { const d = rv(); q[k] = next - d; if (d === 0) next++; pv(q[k]); } a = q[0]; b = q[1]; c = q[2]; pe(a, b); pe(b, c); pe(c, a); }
            else {
              const k = code < 15 ? code : ((code - 16) / 15) | 0, e = EF[k]; a = e & 65535; b = (e - a) / 65536;
              if (code < 15) { c = next++; pv(c); } else { const j = (code - 16) % 15; if (j < 14) c = VF[j]; else { c = next - rv(); pv(c); } }
              pe(b, c); pe(c, a);
            }
            idx[t * 3] = a; idx[t * 3 + 1] = b; idx[t * 3 + 2] = c;
          }
        }
        const runs = []; for (let i = 0; i < M[7].length; i += 2) runs.push([M[7][i], M[7][i + 1]]);
        sculptRaw[name] = { n, pos, idx, runs, ao, nrm, skin, half: name.endsWith("~") };
      }
    }
    // One group of a model ("kestrel.body") as a geometry: its whole part and its mirrored half together.
    // Attributes: position (m), normal, aAo, aMat, and skinIndex / skinWeight where the model is skinned.
    function sculptGeo(name) {
      if (sculptGeos[name]) return sculptGeos[name];
      loadSculpts();
      const info = SF_MESH.info[name.split(".")[0]] || {}, parts = [sculptRaw[name], sculptRaw[name + "~"]].filter(Boolean);
      if (!parts.length) return null;
      const A = parts.map((p) => sculptArrays(p, info.crease)); let nv = 0, ni = 0; for (const a of A) { nv += a.count; ni += a.index.length; }
      const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), AO = new Float32Array(nv), MT = new Float32Array(nv), I = new Uint32Array(ni), skinned = parts.some((p) => p.skin);
      const SI = skinned ? new Uint16Array(nv * 4) : null, SW = skinned ? new Float32Array(nv * 4) : null; let v0 = 0, i0 = 0;
      A.forEach((a, k) => {
        P.set(a.position, v0 * 3); N.set(a.normal, v0 * 3); AO.set(a.aAo, v0); MT.set(a.aMat, v0);
        for (let i = 0; i < a.index.length; i++) I[i0 + i] = a.index[i] + v0;
        const sk = parts[k].skin, mir = info.mirror;        // mirror: which bone stands for each bone on the other side of the body
        if (skinned) for (let i = 0; i < a.count; i++) {
          const s = a.src[i] * 3, w = sk ? sk[s + 2] / 255 : 1, fl = mir && a.flip[i]; let b0 = sk ? sk[s] : 0, b1 = sk ? sk[s + 1] : 0; if (fl) { b0 = mir[b0]; b1 = mir[b1]; }
          SI[(v0 + i) * 4] = b0; SI[(v0 + i) * 4 + 1] = b1; SW[(v0 + i) * 4] = w; SW[(v0 + i) * 4 + 1] = 1 - w;
        }
        v0 += a.count; i0 += a.index.length;
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(P, 3)); g.setAttribute("normal", new THREE.BufferAttribute(N, 3)); g.setAttribute("aAo", new THREE.BufferAttribute(AO, 1)); g.setAttribute("aMat", new THREE.BufferAttribute(MT, 1));
      if (skinned) { g.setAttribute("skinIndex", new THREE.BufferAttribute(SI, 4)); g.setAttribute("skinWeight", new THREE.BufferAttribute(SW, 4)); }
      g.setIndex(new THREE.BufferAttribute(nv > 65535 ? I : new Uint16Array(I), 1));
      g.computeBoundingSphere();
      return (sculptGeos[name] = g);
    }
    const sculptInfo = (model) => (typeof SF_MESH === "undefined" ? null : SF_MESH.info[model]) || null;

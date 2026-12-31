
    /* ================================================================ *
     * WHAT A SHOT LEAVES BEHIND
     * Tracers, muzzle light, dust and chips and sparks where bullets land, holes in the
     * walls, brass on the ground, the charge itself, and what happens when it goes off:
     * in a dye works, that is a lot of colour.
     * ================================================================ */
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
    float a = smoothstep(er, er + 0.3, body + (n - 0.5) * 0.7) * vCol.a * smoothstep(1.0, 0.7, r);      // (and nothing reaches the edge of its square)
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
    // A chip or a shard: a small broken piece, no two the same shape, with a lit face and a dark edge to it.
    float sd = vK.z * 7.3, top = 0.2 * (0.45 + 0.9 * pn(vec2(p.x * 3.2 + sd, sd))), bot = 0.2 * (0.45 + 0.9 * pn(vec2(p.x * 2.6 - sd, sd + 4.0)));
    if (p.y > top || p.y < -bot || abs(p.x) > 0.5 - 0.12 * pn(vec2(p.y * 9.0, sd))) discard;
    gl_FragColor = vec4(sfOut(vCol.rgb * (p.y < -bot + 0.07 ? 0.5 : 0.85 + 0.4 * p.x)), 1.0);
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
      // (Across its width a tracer is a hot thread with a faint halo, not a beam.)
      const tMesh = new THREE.Mesh(tGeo, new THREE.ShaderMaterial({
        defines: DEFINES(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        vertexShader: "attribute vec3 aUvw; varying vec3 vU; void main(){ vU = aUvw; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }",
        fragmentShader: GLSL_OUT + "varying vec3 vU; void main(){ float a = pow(1.0 - abs(vU.x), 3.0) * smoothstep(0.0, 0.25, vU.y) * smoothstep(1.0, 0.85, vU.y); gl_FragColor = vec4(sfOut(vec3(1.0, 0.84, 0.55) * a * vU.z * 3.4), 1.0); }",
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
    // Dye that has landed: a ragged pool, darker at its rim where it dried last, with drops flung past it. No two are
    // one shape: each has its own number of lobes, is drawn out its own way, and throws its drops its own way.
    float s1 = fract(sin(vSeed * 12.9898) * 43758.5453), s2 = fract(sin(vSeed * 78.233 + 3.7) * 24634.633), s3 = fract(sin(vSeed * 39.346 + 9.1) * 31718.927);
    float sa = s3 * 6.2832; vec2 sdr = vec2(cos(sa), sin(sa)); p += sdr * dot(p, sdr) * (s2 * 0.55 - 0.1);
    a = atan(p.y, p.x); r = length(p) * 2.0;
    float rag = (0.09 + 0.1 * s1) * sin(a * (2.0 + floor(s1 * 3.0)) + vSeed) + 0.09 * sin(a * (5.0 + floor(s2 * 4.0)) - vSeed * 1.7) + 0.05 * sin(a * (9.0 + floor(s3 * 6.0)) + vSeed * 2.3);
    float body = smoothstep(0.72, 0.6, r + rag), edge = smoothstep(0.5, 0.68, r + rag) * body;
    float spoke = pow(max(0.0, sin(a * (3.0 + floor(s2 * 3.0)) + vSeed * 3.0)) * max(0.0, sin(a * (7.0 + floor(s1 * 5.0)) - vSeed)), 3.0);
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
      // The charge is a sculpt like the weapons (tools/sculpt/models/charge.py): five sticks, two straps, a clockwork timer with a lamp.
      const bomb = new THREE.Mesh(sculptGeo("charge.body"), sculptMaterial({ fill: true, tint: [[0.3, 0.28, 0.22], [0.2, 0.2, 0.2], [0.2, 0.15, 0.1], [0.2, 0.185, 0.13], [0.5, 0.3, 0.1], [0.5, 0.45, 0.38]] }));
      bomb.visible = false; bomb.matrixAutoUpdate = false; bomb.frustumCulled = false; scene.add(bomb);
      const lampAt = (sculptInfo("charge").lamp || [0, 128, 0]).map((q) => q * 0.001), _lamp = V3();
      let beepAt = 0, shake = 0, flashLife = 0, smokeT = 0, glowAt = 0; const smokeAt = V3();
      const _bm = new THREE.Matrix4(), _bp = V3(), _bs = V3(1.3, 1.3, 1.3);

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
          decal(x, y, z, nx, ny, nz, (sf === S.wood ? 0.07 : 0.09 + Math.random() * 0.04) * (1 + (far - 1) * 0.7));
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
        emit(2, x, y + 1.0, z, 0, 0, 0, 7.5, 0.2, 18, 15, 10, 1, { drag: 0 });
        emit(2, x, y + 0.9, z, 0, 1.5, 0, 2.6, 0.34, 22, 17, 9, 1, { grow: 5, drag: 1 });          // the fireball's white heart
        for (let i = 0; i < 12; i++) emit(2, x + rnd(0.9), y + 0.5 + Math.random() * 1.2, z + rnd(0.9), rnd(4), 2 + Math.random() * 4, rnd(4), 1.2 + Math.random(), 0.45 + Math.random() * 0.45, 11, 4.6, 0.9, 1, { grow: 3, drag: 2.4 });
        // (the fire does not go out at once: it rolls up, darkening, into the smoke)
        for (let i = 0; i < 10; i++) emit(2, x + rnd(1.1), y + 0.7 + Math.random() * 1.4, z + rnd(1.1), rnd(1.6), 1.6 + Math.random() * 2.2, rnd(1.6), 1.5 + Math.random() * 0.9, 0.9 + Math.random() * 0.8, 6.5, 2.0, 0.35, 1, { grow: 1.6, drag: 1.6 });
        // Two: a skirt of dust along the ground, plumes of powder each in one colour, and what the blast broke.
        for (let i = 0; i < 20; i++) { const a = i / 20 * TAU + rnd(0.15), sp = 8 + Math.random() * 5; emit(0, x + Math.cos(a) * 0.6, y + 0.25, z + Math.sin(a) * 0.6, Math.cos(a) * sp, 0.6, Math.sin(a) * sp, 0.7, 1.5 + Math.random() * 0.6, 0.74, 0.68, 0.58, 0.55, { grow: 1.6, drag: 2.6 }); }
        for (let k = 0; k < 11; k++) {
          const c = DYES[k % 4], a = k / 11 * TAU + rnd(0.3), el = 0.5 + Math.random() * 0.8, sp = 9 + Math.random() * 7, dx = Math.cos(a) * Math.cos(el), dy = Math.sin(el), dz = Math.sin(a) * Math.cos(el);
          for (let j = 0; j < 4; j++) { const f = 1 - j * 0.2; emit(0, x + dx * 0.5, y + 0.6, z + dz * 0.5, dx * sp * f + rnd(0.6), dy * sp * f + rnd(0.6), dz * sp * f + rnd(0.6), 0.75 + j * 0.25, 4.0 + Math.random() * 1.6, c[0] * 1.2, c[1] * 1.2, c[2] * 1.2, 0.85, { grow: 0.95 + j * 0.12, drag: 1.7, grav: 0.7 }); }
        }
        for (let i = 0; i < 12; i++) emit(0, x + rnd(1.2), y + 0.8 + Math.random() * 1.6, z + rnd(1.2), rnd(2.5), 2 + Math.random() * 3, rnd(2.5), 1.4 + Math.random(), 3.2 + Math.random() * 1.6, 0.17, 0.16, 0.15, 0.72, { grow: 1.2, drag: 1.1, grav: -0.5 });
        for (let i = 0; i < 40; i++) emit(1, x, y + 0.5, z, rnd(16), 4 + Math.random() * 15, rnd(16), 0.09, 0.5 + Math.random() * 0.7, 10, 5, 1.6, 1, { grav: 9, drag: 0.6 });
        for (let i = 0; i < 34; i++) { const wood = i % 3; emit(3, x + rnd(0.6), y + 0.4, z + rnd(0.6), rnd(10), 4 + Math.random() * 10, rnd(10), 0.05 + Math.pow(Math.random(), 2.2) * 0.2, 2.6, wood ? 0.4 : 0.62, wood ? 0.27 : 0.36, wood ? 0.15 : 0.22, 1, { grav: 9.8, drag: 0.25, floor: y + 0.03, spin: rnd(14) }); }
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
            if (e && e.alive && c && c.mesh.visible) {
              bomb.visible = true;
              // being set, it is already on the ground between the hands, where it will stay; otherwise it rides on its carrier's back
              if (e.planting >= 0 && c.act > 0.6) { bomb.matrix.makeRotationY(e.yaw + PI / 2); bomb.matrix.setPosition(e.x - Math.sin(e.yaw) * 0.45, e.y + 0.002, e.z - Math.cos(e.yaw) * 0.45); }
              else { _bm.makeRotationY(PI / 2); _bm.setPosition(0, 0.07, 0.138); bomb.matrix.multiplyMatrices(c.bones[BONE.chest].matrixWorld, _bm); _bm.makeRotationX(PI / 2); bomb.matrix.multiply(_bm); }
            }
          } else if (b.st === "dropped" || b.st === "planted" || b.st === "defused") {
            // Set down in a vat, it stands in the dye, not under it.
            let by = b.y; for (const p of MAP.props) if (p.type === "dye" && Math.hypot(b.x - p.x, b.z - p.z) < p.r) by = Math.max(by, p.y - 0.04);
            bomb.visible = true; bomb.matrix.makeRotationY(b.x * 3.1 + b.z); bomb.matrix.scale(_bs); bomb.matrix.setPosition(b.x, by + 0.002, b.z);      // (on the ground it is drawn a little large, to be found)
            const lp = _lamp.set(lampAt[0], lampAt[1] + 0.012, lampAt[2]).applyMatrix4(bomb.matrix);      // the lamp on the timer
            if (b.st === "planted") {
              // It beeps faster as the time runs out, and the lamp flashes with each beep.
              const left = Math.max(0, b.boomAt - t), every = left < 4 ? 0.13 : left < 10 ? 0.3 : left < 20 ? 0.55 : 0.95;
              if (t >= beepAt) { beepAt = t + every; emit(2, lp.x, lp.y, lp.z, 0, 0, 0, 0.42, 0.12, 16, 1.4, 0.7, 1, { drag: 0 }); emit(2, b.x, by + 0.05, b.z, 0, 0, 0, 2.6, 0.16, 1.6, 0.14, 0.07, 1, { drag: 0 }); bus.emit("beep", b, left); }
              if (t >= glowAt) { glowAt = t + 0.2; emit(2, lp.x, lp.y, lp.z, 0, 0, 0, 0.16, 0.24, 5, 0.5, 0.25, 1, { drag: 0 }); }
            } else if (b.st === "dropped") { if (t >= beepAt) { beepAt = t + 1.1; emit(2, lp.x, lp.y, lp.z, 0, 0, 0, 0.5, 0.2, 9, 6, 1.2, 1, { drag: 0 }); } if (t >= glowAt) { glowAt = t + 0.2; emit(2, lp.x, lp.y, lp.z, 0, 0, 0, 0.16, 0.24, 4, 2.6, 0.5, 1, { drag: 0 }); } }
          }
          bomb.matrixWorldNeedsUpdate = true;
        },
      };
    })();

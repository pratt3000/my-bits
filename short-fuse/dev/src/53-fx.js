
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
